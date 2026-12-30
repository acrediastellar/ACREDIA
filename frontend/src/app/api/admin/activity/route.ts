import { NextRequest, NextResponse } from 'next/server';
import { auditActorId } from '@/lib/adminAudit';
import { z } from 'zod';
import { captureException } from '@/lib/debug';
import { enforceRateLimit } from '@/lib/rateLimit';
import { getServiceRoleClient, requireAdminRequest } from '@/lib/serverAuth';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 25;

const querySchema = z.object({
    page: z.coerce.number().int().min(1).max(10_000).catch(1),
    action: z.string().regex(/^[a-z_]{1,60}$/).optional().catch(undefined),
});

function fail(error: string, status: number) {
    return NextResponse.json({ success: false, error }, { status });
}

/** Every recorded admin and team action across all institutions, newest first. */
export async function GET(request: NextRequest) {
    try {
        const limited = await enforceRateLimit(request, {
            prefix: 'admin-activity',
            windowSeconds: 60,
            maxRequests: 60,
        });
        if (limited) return limited;

        const admin = await requireAdminRequest(request);
        if (!admin.ok) return fail(admin.error, admin.status);

        const params = request.nextUrl.searchParams;
        const { page, action } = querySchema.parse({
            page: params.get('page') ?? 1,
            action: params.get('action') || undefined,
        });

        const supabase = getServiceRoleClient();
        let query = supabase
            .from('admin_audit_logs')
            .select(
                'id, action, actor_admin_id, target_institution_id, requester_email, previous_poc_email, new_poc_email, details, created_at',
                { count: 'exact' },
            )
            .order('created_at', { ascending: false })
            .order('id');
        if (action) query = query.eq('action', action);
        const from = (page - 1) * PAGE_SIZE;
        const { data, count, error } = await query.range(from, from + PAGE_SIZE - 1);
        // A page past the end is an empty page, not a failure.
        if (error && error.code !== 'PGRST103') throw error;

        const rows = data ?? [];
        const actorIds = [...new Set(rows.map(auditActorId).filter((id) => id !== null))];
        const institutionIds = [...new Set(rows.map((row) => row.target_institution_id).filter(Boolean))];
        const [actors, institutions] = await Promise.all([
            actorIds.length
                ? supabase.from('profiles').select('id, email').in('id', actorIds)
                : { data: [], error: null },
            institutionIds.length
                ? supabase.from('institutions').select('id, name').in('id', institutionIds)
                : { data: [], error: null },
        ]);
        if (actors.error) throw actors.error;
        if (institutions.error) throw institutions.error;
        const actorEmails = new Map(actors.data.map((row) => [row.id, row.email]));
        const institutionNames = new Map(institutions.data.map((row) => [row.id, row.name]));

        return NextResponse.json({
            success: true,
            total: count ?? 0,
            page,
            pageSize: PAGE_SIZE,
            entries: rows.map((row) => ({
                id: row.id,
                action: row.action,
                actorEmail: actorEmails.get(auditActorId(row)) ?? null,
                institutionId: row.target_institution_id ?? null,
                institutionName: institutionNames.get(row.target_institution_id) ?? null,
                requesterEmail: row.requester_email ?? null,
                previousPocEmail: row.previous_poc_email ?? null,
                newPocEmail: row.new_poc_email ?? null,
                details: row.details ?? {},
                createdAt: row.created_at,
            })),
        });
    } catch (error) {
        captureException(error, { context: 'GET /api/admin/activity' });
        return fail('Failed to load activity', 500);
    }
}
