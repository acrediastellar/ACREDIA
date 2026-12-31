import type { SupabaseClient } from '@supabase/supabase-js';
import { canWrite, type InstitutionRole } from './institutionMembership';

/**
 * Who is behind an institution's staff wallets (docs/decisions/0015).
 *
 * This names wallets. It never says whether one may issue: only the contract
 * decides that, and `getStaffWallets` in contracts.ts reads it from there.
 */
export interface StaffWalletView {
    address: string;
    /** The person's place on the team, or null once they have been removed. */
    memberId: string | null;
    name: string | null;
    email: string | null;
    isYou: boolean;
    /** Whether this person's role still lets them issue. */
    mayIssue: boolean;
}

export async function listStaffWallets(
    client: SupabaseClient,
    institutionId: string,
    viewerUserId: string | null,
): Promise<StaffWalletView[]> {
    const { data, error } = await client
        .from('institution_staff_wallets')
        .select('wallet_address, auth_user_id')
        .eq('institution_id', institutionId)
        .order('linked_at', { ascending: true });
    if (error) throw error;

    const rows = (data ?? []) as Array<{ wallet_address: string; auth_user_id: string }>;
    if (rows.length === 0) return [];
    const userIds = [...new Set(rows.map((row) => row.auth_user_id))];

    const [members, profiles] = await Promise.all([
        client
            .from('institution_users')
            .select('id, auth_user_id, role')
            .eq('institution_id', institutionId)
            .eq('status', 'active')
            .in('auth_user_id', userIds),
        client.from('profiles').select('id, full_name, email').in('id', userIds),
    ]);
    if (members.error) throw members.error;
    if (profiles.error) throw profiles.error;

    const memberOf = new Map((members.data ?? []).map((row) => [row.auth_user_id as string, row]));
    const profileOf = new Map((profiles.data ?? []).map((row) => [row.id as string, row]));

    return rows.map((row) => {
        const member = memberOf.get(row.auth_user_id);
        const profile = profileOf.get(row.auth_user_id);
        return {
            address: row.wallet_address,
            memberId: (member?.id as string | undefined) ?? null,
            name: (profile?.full_name as string | null | undefined) ?? null,
            email: (profile?.email as string | null | undefined) ?? null,
            isYou: row.auth_user_id === viewerUserId,
            mayIssue: member ? canWrite(member.role as InstitutionRole) : false,
        };
    });
}
