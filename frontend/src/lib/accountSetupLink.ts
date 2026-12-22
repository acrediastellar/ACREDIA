import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * A single-use link that lets an invited person set their first password.
 *
 * Provisioning creates the account up front with its email confirmed, and
 * Supabase refuses to generate an `invite` link for a confirmed account
 * (`email_exists`). A `recovery` link signs the same person in once, and the
 * accept-invite page handles both.
 */
export function generateAccountSetupLink(client: SupabaseClient, email: string, redirectTo: string) {
    return client.auth.admin.generateLink({ type: 'recovery', email, options: { redirectTo } });
}
