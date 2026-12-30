/** Plain wording for the admin audit trail, shared by the institution page and Activity. */

export const ACTION_LABELS: Record<string, string> = {
    create_institution: 'Institution added',
    update_institution: 'Institution details changed',
    authorize_institution: 'Issuing rights granted',
    suspend_institution: 'Institution suspended',
    revoke_credential: 'Credential revoked by platform',
    pause_contract: 'Contract paused',
    resume_contract: 'Contract resumed',
    set_guardian: 'Emergency wallet changed',
    cancel_owner_transfer: 'Ownership transfer cancelled',
    poc_handover: 'Contact handed over',
    generate_recovery_link: 'Password reset link created',
    generate_invite_link: 'Invitation link created',
    regenerate_invite_link: 'Invitation link renewed',
    accept_invite: 'Invitation accepted',
    triage_self_signup: 'Self sign-up reviewed',
    deactivate_account: 'Account deactivated',
    invite_member: 'Team member invited',
    resend_member_invite: 'Team invitation resent',
    remove_member: 'Team member removed',
    change_member_role: 'Team member role changed',
    reset_two_step: 'Two-step login reset',
    create_student: 'Student added',
    update_student: 'Student details changed',
    deactivate_student: 'Student deactivated',
    reactivate_student: 'Student reactivated',
    bulk_import_students: 'Students imported',
    invite_student: 'Student invited',
    generate_student_invite: 'Student invitation created',
    claim_wallet_attempt: 'Student wallet claim started',
    claim_wallet_success: 'Student wallet claimed',
};

export function actionLabel(action: string): string {
    return ACTION_LABELS[action] ?? action.replace(/_/g, ' ');
}

const FIELD_LABELS: Record<string, string> = {
    name: 'name',
    country: 'country',
    accreditation_ref: 'accreditation reference',
    internal_notes: 'internal notes',
};

export interface AuditDetailSource {
    action: string;
    previousPocEmail: string | null;
    newPocEmail: string | null;
    details: Record<string, unknown>;
}

const text = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() ? value.trim() : null;

/** What happened, in one line, or null when the action says it all. */
export function describeAuditEntry(entry: AuditDetailSource): string | null {
    const { details } = entry;
    const parts: string[] = [];

    if (entry.previousPocEmail && entry.newPocEmail) {
        parts.push(`${entry.previousPocEmail} → ${entry.newPocEmail}`);
    } else if (entry.newPocEmail) {
        parts.push(entry.newPocEmail);
    }
    if (entry.action === 'set_guardian') parts.push(text(details.guardian) ?? 'Removed');
    if (text(details.tokenId)) parts.push(`Token ${details.tokenId}`);
    if (details.changes && typeof details.changes === 'object') {
        const fields = Object.keys(details.changes).map((key) => FIELD_LABELS[key] ?? key);
        if (fields.length > 0) parts.push(`Changed ${fields.join(', ')}`);
    }
    if (text(details.verificationMethod)) parts.push(`Checked by: ${details.verificationMethod}`);
    // The link routes store this placeholder when the admin gives no reason.
    const reason = text(details.reason);
    if (reason && reason !== 'Admin fallback link generation') parts.push(reason);
    if (text(details.notes)) parts.push(String(details.notes));

    return parts.length > 0 ? parts.join(' · ') : null;
}

export function auditTransactionHash(details: Record<string, unknown>): string | null {
    return text(details.transactionHash);
}
