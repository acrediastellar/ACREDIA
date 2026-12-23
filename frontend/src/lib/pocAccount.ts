import type { SupabaseClient, User } from '@supabase/supabase-js';
import { structuredLog } from './debug';
import { isTrustedAdminEmail } from './serverAuth';

/** The account cannot be used as an institution contact, for a reason worth showing. */
export class PocAccountError extends Error {
    constructor(
        message: string,
        readonly status = 409,
    ) {
        super(message);
        this.name = 'PocAccountError';
    }
}

const USERS_PER_PAGE = 1000;

/** `email` must be lower case. */
export async function findUserByEmail(supabase: SupabaseClient, email: string): Promise<User | null> {
    for (let page = 1; ; page += 1) {
        const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: USERS_PER_PAGE });
        if (error) throw error;
        const match = data.users.find((user) => user.email?.toLowerCase() === email);
        if (match) return match;
        if (data.users.length < USERS_PER_PAGE) return null;
    }
}

/**
 * Finds or creates the login for an institution's point of contact.
 *
 * An account has exactly one role, and making it a contact overwrites that
 * role. So an email that already belongs to an administrator, a student or
 * another institution is refused: otherwise an admin who typed their own
 * address would lock themselves out of the admin console.
 */
export async function provisionPocAccount(
    supabase: SupabaseClient,
    { email, name, institutionId }: { email: string; name: string; institutionId?: string },
    requestId: string,
): Promise<string> {
    if (isTrustedAdminEmail(email)) {
        throw new PocAccountError(
            'This email belongs to an Acredia administrator. Use a different email for the institution’s contact.',
        );
    }

    const { data: created, error: createError } = await supabase.auth.admin.createUser({
        email,
        email_confirm: true,
        user_metadata: { name, role: 'institution' },
    });

    let userId = created?.user?.id ?? null;

    if (createError) {
        if (!createError.message.toLowerCase().includes('already')) {
            structuredLog('ERROR', 'Failed to create the POC account', requestId, { error: createError });
            throw new PocAccountError(`Could not create the contact’s account: ${createError.message}`, 500);
        }

        userId = (await findUserByEmail(supabase, email))?.id ?? null;
        if (!userId) throw new PocAccountError('Could not find the contact’s existing account.', 500);

        const [profile, student, memberships] = await Promise.all([
            supabase.from('profiles').select('role').eq('id', userId).maybeSingle(),
            supabase.from('students').select('id').eq('auth_user_id', userId).limit(1).maybeSingle(),
            supabase
                .from('institution_users')
                .select('institution_id')
                .eq('auth_user_id', userId)
                .in('status', ['active', 'invited']),
        ]);
        const lookupError = profile.error ?? student.error ?? memberships.error;
        if (lookupError) throw lookupError;

        if (profile.data?.role === 'admin') {
            throw new PocAccountError(
                'This email belongs to an administrator account. Use a different email for the institution’s contact.',
            );
        }
        if (profile.data?.role === 'student' || student.data) {
            throw new PocAccountError(
                'This email belongs to a student account. Use a different email for the institution’s contact.',
            );
        }
        if ((memberships.data ?? []).some((row) => row.institution_id !== institutionId)) {
            throw new PocAccountError(
                'This email already belongs to another institution’s team. Use a different email for this contact.',
            );
        }
    }

    if (!userId) throw new PocAccountError('Could not resolve the contact’s account.', 500);

    const { error: profileError } = await supabase.from('profiles').upsert(
        {
            id: userId,
            email,
            role: 'institution',
            full_name: name,
            is_active: true,
            deactivated_at: null,
            deactivated_reason: null,
        },
        { onConflict: 'id' },
    );
    if (profileError) throw profileError;

    return userId;
}
