import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { captureException } from '@/lib/debug';
import { enforceRateLimit } from '@/lib/rateLimit';
import { getServiceRoleClient, requireAdminRequest } from '@/lib/serverAuth';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 25;
const STATUSES = ['new', 'read', 'replied', 'spam'] as const;
const RATE_LIMIT = { prefix: 'admin-messages', windowSeconds: 60, maxRequests: 60 } as const;

const querySchema = z.object({
    page: z.coerce.number().int().min(1).max(10_000).catch(1),
    status: z.enum(STATUSES).optional().catch(undefined),
});
const patchSchema = z.object({ id: z.string().uuid(), status: z.enum(STATUSES) });

function fail(error: string, status: number) {
    return NextResponse.json({ success: false, error }, { status });
}

/** Messages from the public contact form, newest first. */
export async function GET(request: NextRequest) {
    try {
        const limited = await enforceRateLimit(request, RATE_LIMIT);
        if (limited) return limited;
        const admin = await requireAdminRequest(request);
        if (!admin.ok) return fail(admin.error, admin.status);

        const params = request.nextUrl.searchParams;
        const { page, status } = querySchema.parse({
            page: params.get('page') ?? 1,
            status: params.get('status') || undefined,
        });

        const supabase = getServiceRoleClient();
        let query = supabase
            .from('contact_messages')
            .select('id, name, email, message, status, created_at, handled_at', { count: 'exact' })
            .order('created_at', { ascending: false })
            .order('id');
        if (status) query = query.eq('status', status);
        const from = (page - 1) * PAGE_SIZE;
        const [{ data, count, error }, unread] = await Promise.all([
            query.range(from, from + PAGE_SIZE - 1),
            supabase
                .from('contact_messages')
                .select('id', { count: 'exact', head: true })
                .eq('status', 'new'),
        ]);
        // A page past the end is an empty page, not a failure.
        if (error && error.code !== 'PGRST103') throw error;
        if (unread.error) throw unread.error;

        return NextResponse.json({
            success: true,
            total: count ?? 0,
            unread: unread.count ?? 0,
            page,
            pageSize: PAGE_SIZE,
            messages: (data ?? []).map((row) => ({
                id: row.id,
                name: row.name,
                email: row.email,
                message: row.message,
                status: row.status,
                createdAt: row.created_at,
                handledAt: row.handled_at ?? null,
            })),
        });
    } catch (error) {
        captureException(error, { context: 'GET /api/admin/messages' });
        return fail('Failed to load messages', 500);
    }
}

export async function PATCH(request: NextRequest) {
    try {
        const limited = await enforceRateLimit(request, RATE_LIMIT);
        if (limited) return limited;
        const admin = await requireAdminRequest(request);
        if (!admin.ok) return fail(admin.error, admin.status);

        const parsed = patchSchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return fail('Invalid message update', 400);

        const { id, status } = parsed.data;
        // Retention counts from handled_at, so it is set only once dealt with.
        const handled = status === 'replied' || status === 'spam';
        const { data, error } = await getServiceRoleClient()
            .from('contact_messages')
            .update({ status, handled_at: handled ? new Date().toISOString() : null })
            .eq('id', id)
            .select('id')
            .maybeSingle();
        if (error) throw error;
        if (!data) return fail('Message not found', 404);

        return NextResponse.json({ success: true });
    } catch (error) {
        captureException(error, { context: 'PATCH /api/admin/messages' });
        return fail('Failed to update the message', 500);
    }
}
