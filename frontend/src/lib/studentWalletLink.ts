import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Finds which of the issuing institution's students each newly issued
 * credential belongs to, by the wallet on that institution's own list. Another
 * institution's list proves nothing about who holds this one's credentials.
 */
export async function findStudentIdsByWallet(
    supabase: SupabaseClient,
    wallets: string[],
    institutionId: string | null,
): Promise<Map<string, string>> {
    if (wallets.length === 0 || !institutionId) return new Map();

    const { data, error } = await supabase
        .from('students')
        .select('id, wallet_address')
        .eq('institution_id', institutionId)
        .in('wallet_address', wallets);
    if (error) throw error;

    return new Map((data ?? []).map((student) => [student.wallet_address as string, student.id as string]));
}
