import type { SupabaseClient } from '@supabase/supabase-js';
import { selectIn } from './selectIn';

/** The wallets these accounts have proven, by account. Most have none. */
export async function findWalletsByAccount(
    supabase: SupabaseClient,
    accountIds: Array<string | null>,
): Promise<Map<string, string>> {
    const rows = await selectIn<{ auth_user_id: string; wallet_address: string }>(
        accountIds.filter((id): id is string => Boolean(id)),
        (ids) =>
            supabase.from('student_wallets').select('auth_user_id, wallet_address').in('auth_user_id', ids),
    );
    return new Map(rows.map((row) => [row.auth_user_id, row.wallet_address]));
}

/**
 * The issuing institution's student who holds this wallet, if any. Used by the
 * indexer, which sees only the chain; the app knows the student directly.
 */
export async function findStudentIdByWallet(
    supabase: SupabaseClient,
    wallet: string | null,
    institutionId: string | null,
): Promise<string | null> {
    if (!wallet || !institutionId) return null;

    const { data: owner, error: ownerError } = await supabase
        .from('student_wallets')
        .select('auth_user_id')
        .eq('wallet_address', wallet)
        .maybeSingle();
    if (ownerError) throw ownerError;
    if (!owner) return null;

    const { data: student, error } = await supabase
        .from('students')
        .select('id')
        .eq('institution_id', institutionId)
        .eq('auth_user_id', owner.auth_user_id)
        .limit(1)
        .maybeSingle();
    if (error) throw error;
    return (student?.id as string | undefined) ?? null;
}
