import type { SupabaseClient } from '@supabase/supabase-js';
import { captureException, structuredLog } from './debug';

export interface AdminAuditEntry {
    action: string;
    actorId: string;
    institutionId?: string | null;
    details?: Record<string, unknown>;
}

/**
 * Records an admin action. Returns whether it was recorded: by the time this
 * runs the action has happened, so a failure is reported, not thrown.
 */
export async function recordAdminAction(
    supabase: SupabaseClient,
    entry: AdminAuditEntry,
    requestId: string,
): Promise<boolean> {
    const { error } = await supabase.from('admin_audit_logs').insert({
        action: entry.action,
        actor_admin_id: entry.actorId,
        target_institution_id: entry.institutionId ?? null,
        details: entry.details ?? {},
    });
    if (!error) return true;

    structuredLog('ERROR', 'Failed to record an admin action', requestId, { action: entry.action, error });
    captureException(error, { context: 'recordAdminAction', action: entry.action });
    return false;
}
