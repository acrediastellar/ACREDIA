import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Finds which student account each newly issued credential belongs to.
 *
 * A wallet address alone is not proof: institutions type in the wallets on
 * their rosters. So a student is matched only if either
 *
 *  - the issuing institution itself put that wallet on its roster, or
 *  - the student proved they control the wallet, through `/claim`
 *    (`claimed_at`). They then receive credentials from every institution.
 *
 * Without the second rule, a credential issued after a student claimed their
 * account never appeared in it. Without the proof, one institution's roster
 * could capture credentials another institution issued.
 *
 * `students` is written only by server routes, so `claimed_at` can be trusted.
 */
export async function findStudentIdsByWallet(
    supabase: SupabaseClient,
    wallets: string[],
    institutionId: string | null,
): Promise<Map<string, string>> {
    const idByWallet = new Map<string, string>();
    if (wallets.length === 0) return idByWallet;

    const { data, error } = await supabase
        .from('students')
        .select('id, wallet_address, institution_id, claimed_at')
        .in('wallet_address', wallets);
    if (error) throw error;

    for (const student of data ?? []) {
        const onOwnRoster = institutionId !== null && student.institution_id === institutionId;
        if (student.wallet_address && (onOwnRoster || student.claimed_at)) {
            idByWallet.set(student.wallet_address, student.id);
        }
    }
    return idByWallet;
}
