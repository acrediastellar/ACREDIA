import type { SupabaseClient } from '@supabase/supabase-js';
import { SETUP_LINK_VALID_HOURS } from './accountSetupLink';
import { captureException } from './debug';
import { InviteDeliveryError, sendInviteEmail } from './inviteEmail';
import { isTrustedAdminEmail } from './serverAuth';

/** The student cannot be invited, for a reason worth showing. */
export class StudentAccountError extends Error {
    constructor(
        message: string,
        readonly status = 409,
        readonly rateLimited = false,
    ) {
        super(message);
        this.name = 'StudentAccountError';
    }
}

// Says nothing about whose account it is.
const EMAIL_IN_USE =
    'This email already belongs to another Acredia account. Ask the student for a different email address.';

const ALREADY_SET_UP =
    'This student has already set up their account. They can sign in, or choose “Forgot password” on the sign-in page.';

export interface InvitableStudent {
    id: string;
    name: string;
    email: string;
    status: string;
    auth_user_id: string | null;
    invite_accepted_at: string | null;
}

export const INVITABLE_STUDENT_COLUMNS =
    'id, name, email, status, auth_user_id, invite_accepted_at';

/** `emailed`: a set-up link is in the student's inbox. `linked`: they already had an account. */
export type StudentInviteOutcome = 'emailed' | 'linked';

/** Emails the set-up link, or finds the account the student already uses. */
async function deliverStudentInvite(
    supabase: SupabaseClient,
    student: InvitableStudent,
    redirectTo: string,
): Promise<{ userId: string; outcome: StudentInviteOutcome }> {
    if (student.auth_user_id && student.invite_accepted_at) {
        throw new StudentAccountError(ALREADY_SET_UP);
    }

    const email = student.email.toLowerCase();
    // An account has one role. Inviting an administrator or a member of an
    // institution as a student would let the invitation reset their password.
    if (isTrustedAdminEmail(email)) throw new StudentAccountError(EMAIL_IN_USE);

    const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('id, role')
        .eq('email', email)
        .maybeSingle();
    if (profileError) throw profileError;
    if (profile && profile.role !== 'student') throw new StudentAccountError(EMAIL_IN_USE);

    if (profile) {
        // Another institution's student. They proved the email is theirs by
        // opening that invitation, so this record joins the same account.
        const { data: accepted, error } = await supabase
            .from('students')
            .select('id')
            .eq('auth_user_id', profile.id)
            .not('invite_accepted_at', 'is', null)
            .limit(1);
        if (error) throw error;
        if (accepted?.length) return { userId: profile.id as string, outcome: 'linked' };
    }

    let delivery: Awaited<ReturnType<typeof sendInviteEmail>>;
    try {
        delivery = await sendInviteEmail(supabase, email, redirectTo, {
            name: student.name,
            role: 'student',
        });
    } catch (error) {
        if (!(error instanceof InviteDeliveryError)) throw error;
        throw error.rateLimited
            ? new StudentAccountError(
                  'Too many invitation emails were sent recently. Wait an hour, then send the rest.',
                  429,
                  true,
              )
            : new StudentAccountError(
                  'The invitation email could not be sent. Check the address, then try again.',
                  502,
              );
    }

    if (profile) return { userId: profile.id as string, outcome: 'emailed' };

    // An account with no profile was not made by an invitation.
    if (delivery.existing || !delivery.userId) throw new StudentAccountError(EMAIL_IN_USE);

    const { error: upsertError } = await supabase.from('profiles').upsert(
        {
            id: delivery.userId,
            email,
            role: 'student',
            full_name: student.name,
            is_active: true,
        },
        { onConflict: 'id' },
    );
    if (upsertError) throw upsertError;
    return { userId: delivery.userId, outcome: 'emailed' };
}

/**
 * Invites one student from an institution's list, and records it.
 *
 * The link goes only to the student's inbox. The institution never receives
 * it, because whoever opens it chooses the account's password.
 */
export async function inviteStudent(
    supabase: SupabaseClient,
    args: {
        student: InvitableStudent;
        institutionId: string;
        actorId: string;
        redirectTo: string;
        now?: Date;
    },
): Promise<StudentInviteOutcome> {
    const { student, institutionId, actorId, redirectTo } = args;
    const { userId, outcome } = await deliverStudentInvite(supabase, student, redirectTo);

    const now = args.now ?? new Date();
    const { error: updateError } = await supabase
        .from('students')
        .update(
            outcome === 'linked'
                ? {
                      auth_user_id: userId,
                      status: 'active',
                      invited_at: now.toISOString(),
                      invite_expires_at: null,
                      invite_accepted_at: now.toISOString(),
                  }
                : {
                      auth_user_id: userId,
                      status: 'invited',
                      invited_at: now.toISOString(),
                      invite_expires_at: new Date(
                          now.getTime() + SETUP_LINK_VALID_HOURS * 60 * 60 * 1000,
                      ).toISOString(),
                      invite_accepted_at: null,
                  },
        )
        .eq('id', student.id)
        .eq('institution_id', institutionId);
    if (updateError) throw updateError;

    const { error: auditError } = await supabase.from('admin_audit_logs').insert({
        action: 'invite_student',
        actor_admin_id: actorId,
        target_institution_id: institutionId,
        new_poc_email: student.email,
        new_poc_id: userId,
        details: { studentId: student.id, outcome },
    });
    // The invitation is already sent; failing here would invite a second one.
    if (auditError) captureException(auditError, { context: 'inviteStudent.audit', studentId: student.id });

    return outcome;
}
