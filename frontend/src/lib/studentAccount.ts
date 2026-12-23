import type { SupabaseClient, User } from '@supabase/supabase-js';
import { findUserByEmail } from './pocAccount';
import { isTrustedAdminEmail } from './serverAuth';

/** The student cannot be sent a set-up link, for a reason worth showing. */
export class StudentAccountError extends Error {
    readonly status = 409;

    constructor(message: string) {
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
    name: string;
    email: string;
    auth_user_id: string | null;
    invited_at: string | null;
    invite_accepted_at: string | null;
}

/**
 * Finds or creates the login a student's set-up link will open.
 *
 * The institution receives that link, and it signs in to the account. So it may
 * only ever open an account that was made for this invitation and that nobody
 * uses yet. Without this check, adding an administrator's or another person's
 * email as a "student" would hand the institution their account.
 */
export async function provisionStudentAccount(
    supabase: SupabaseClient,
    student: InvitableStudent,
): Promise<string> {
    if (student.invite_accepted_at) throw new StudentAccountError(ALREADY_SET_UP);
    if (isTrustedAdminEmail(student.email)) throw new StudentAccountError(EMAIL_IN_USE);

    let user: User | null;

    if (student.auth_user_id) {
        const { data, error } = await supabase.auth.admin.getUserById(student.auth_user_id);
        if (error) throw error;
        user = data.user;
    } else {
        const { data, error } = await supabase.auth.admin.createUser({
            email: student.email,
            email_confirm: true,
            user_metadata: { name: student.name, role: 'student' },
        });

        if (!error) {
            const { error: profileError } = await supabase.from('profiles').upsert(
                {
                    id: data.user.id,
                    email: student.email,
                    role: 'student',
                    full_name: student.name,
                    is_active: true,
                },
                { onConflict: 'id' },
            );
            if (profileError) throw profileError;
            return data.user.id;
        }

        if (!error.message.toLowerCase().includes('already')) throw error;
        user = await findUserByEmail(supabase, student.email.toLowerCase());
    }

    if (!user) throw new StudentAccountError(EMAIL_IN_USE);

    const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', user.id)
        .maybeSingle();
    if (profileError) throw profileError;

    // An unused student login can only be left over from an earlier attempt at
    // this invitation. One that has been signed in to before any invitation was
    // sent belongs to its owner. (After an invitation, a sign-in may just be the
    // student opening the link without finishing.)
    const usedByOwner = Boolean(user.last_sign_in_at) && !student.invited_at;
    if (profile?.role !== 'student' || usedByOwner) throw new StudentAccountError(EMAIL_IN_USE);

    return user.id;
}
