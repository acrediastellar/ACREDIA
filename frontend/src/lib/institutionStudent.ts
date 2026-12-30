/** A student as an institution sees them on its own list. */
export interface InstitutionStudent {
    id: string;
    name: string;
    email: string;
    studentRef: string | null;
    walletAddress: string | null;
    status: string;
    hasAccount: boolean;
    invitedAt: string | null;
    inviteExpiresAt: string | null;
    inviteAcceptedAt: string | null;
    deactivatedAt: string | null;
    createdAt: string | null;
}

export const STUDENT_COLUMNS =
    'id, name, email, student_ref, wallet_address, status, auth_user_id, invited_at, invite_expires_at, invite_accepted_at, deactivated_at, created_at';

export function toStudent(row: Record<string, unknown>): InstitutionStudent {
    return {
        id: row.id as string,
        name: (row.name as string) ?? '',
        email: (row.email as string) ?? '',
        studentRef: (row.student_ref as string) ?? null,
        walletAddress: (row.wallet_address as string) ?? null,
        status: (row.status as string) ?? 'invited',
        hasAccount: Boolean(row.auth_user_id),
        invitedAt: (row.invited_at as string) ?? null,
        inviteExpiresAt: (row.invite_expires_at as string) ?? null,
        inviteAcceptedAt: (row.invite_accepted_at as string) ?? null,
        deactivatedAt: (row.deactivated_at as string) ?? null,
        createdAt: (row.created_at as string) ?? null,
    };
}
