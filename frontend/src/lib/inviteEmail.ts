import type { SupabaseClient } from '@supabase/supabase-js';
import { isEmailRateLimitError } from './authFlow';

export class InviteDeliveryError extends Error {
    constructor(
        /** The hourly email limit was reached; the same request works later. */
        readonly rateLimited: boolean,
        cause?: unknown,
    ) {
        super('The invitation email could not be sent', { cause });
        this.name = 'InviteDeliveryError';
    }
}

type DeliveryFailure = { message?: string; code?: string; status?: number };

function deliveryError(error: DeliveryFailure): InviteDeliveryError {
    return new InviteDeliveryError(
        error.status === 429 || isEmailRateLimitError(`${error.code ?? ''} ${error.message ?? ''}`),
        error,
    );
}

function isAlreadyRegistered(error: { message?: string }): boolean {
    return /already (been )?registered|already exists/i.test(error.message ?? '');
}

/**
 * Emails a person a link to set up their own account. The link is never
 * returned, so whoever sends the invitation cannot use it.
 *
 * New accounts, and ones whose first link was never used, get Supabase's
 * invite email. An account that already exists gets a password-reset email to
 * the same page, which handles both.
 */
export async function sendInviteEmail(
    client: SupabaseClient,
    email: string,
    redirectTo: string,
    metadata: Record<string, unknown>,
): Promise<{ userId: string | null; existing: boolean }> {
    const { data, error } = await client.auth.admin.inviteUserByEmail(email, {
        redirectTo,
        data: metadata,
    });
    if (!error) return { userId: data.user?.id ?? null, existing: false };
    if (!isAlreadyRegistered(error)) throw deliveryError(error);

    const { error: resetError } = await client.auth.resetPasswordForEmail(email, { redirectTo });
    if (resetError) throw deliveryError(resetError);
    return { userId: null, existing: true };
}
