import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Resets a member's two-step login after they lose their phone. They still need
 * their password, and set up a new authenticator at their next sign-in.
 */
export class SecondStepResetError extends Error {
    constructor(
        message: string,
        readonly status: number,
    ) {
        super(message);
        this.name = 'SecondStepResetError';
    }
}

/** Removes the member's authenticators and returns whose they were, for the activity log. */
export async function resetMemberSecondStep(
    client: SupabaseClient,
    { institutionId, memberId, actorId }: { institutionId: string; memberId: string; actorId: string },
): Promise<{ userId: string; email: string | null }> {
    const { data: member, error } = await client
        .from('institution_users')
        .select('auth_user_id')
        .eq('id', memberId)
        .eq('institution_id', institutionId)
        .eq('status', 'active')
        .maybeSingle();
    if (error) throw error;
    if (!member) {
        throw new SecondStepResetError('That person is not an active member of this institution.', 404);
    }

    const userId = member.auth_user_id as string;
    if (userId === actorId) {
        throw new SecondStepResetError('Change your own authenticators in Settings.', 400);
    }

    const { data, error: listError } = await client.auth.admin.mfa.listFactors({ userId });
    if (listError) throw listError;
    if (data.factors.length === 0) {
        throw new SecondStepResetError('This person has no authenticator to reset. They set one up when they next sign in.', 409);
    }

    for (const factor of data.factors) {
        const { error: deleteError } = await client.auth.admin.mfa.deleteFactor({ userId, id: factor.id });
        if (deleteError) throw deleteError;
    }

    const { data: profile } = await client.from('profiles').select('email').eq('id', userId).maybeSingle();
    return { userId, email: (profile?.email as string | undefined) ?? null };
}
