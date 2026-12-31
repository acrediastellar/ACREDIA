import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { BACKGROUND_JOB } from '@/lib/backgroundJobs';
import { captureException } from '@/lib/debug';
import { emailProvider } from '@/lib/email';
import { EMAIL_QUEUE, sendQueuedEmailsSoon } from '@/lib/emailQueue';
import { enforceRateLimit } from '@/lib/rateLimit';
import { getServiceRoleClient, requireAdminRequest } from '@/lib/serverAuth';

export const dynamic = 'force-dynamic';

const LIST_LIMIT = 25;

function fail(error: string, status: number) {
    return NextResponse.json({ success: false, error }, { status });
}

async function guard(request: NextRequest) {
    const limited = await enforceRateLimit(request, { prefix: 'admin-system', windowSeconds: 60, maxRequests: 60 });
    if (limited) return limited;
    const admin = await requireAdminRequest(request);
    return admin.ok ? null : fail(admin.error, admin.status);
}

/** Scheduled jobs, the email queue and saved errors, for the admin System page. */
export async function GET(request: NextRequest) {
    try {
        const refused = await guard(request);
        if (refused) return refused;

        const supabase = getServiceRoleClient();
        const latestRun = (job: string) =>
            supabase.from('cron_run_log').select('status, completed_at').eq('job_name', job)
                .order('completed_at', { ascending: false }).limit(1).maybeSingle();
        const countEmails = (status: string) =>
            supabase.from('jobs').select('id', { count: 'exact', head: true }).eq('name', EMAIL_QUEUE).eq('status', status);

        const [jobs, keeper, purge, indexer, waiting, sent, failed, errors] = await Promise.all([
            latestRun(BACKGROUND_JOB),
            latestRun('ttl-keeper'),
            supabase.from('maintenance_runs').select('status, finished_at')
                .order('started_at', { ascending: false }).limit(1).maybeSingle(),
            supabase.from('indexer_state').select('last_ledger, updated_at').eq('id', 'main').maybeSingle(),
            countEmails('pending'),
            countEmails('completed'),
            supabase.from('jobs').select('id, payload, error_log, updated_at', { count: 'exact' })
                .eq('name', EMAIL_QUEUE).eq('status', 'failed')
                .order('updated_at', { ascending: false }).limit(LIST_LIMIT),
            supabase.from('app_errors').select('fingerprint, message, context, occurrences, first_seen_at, last_seen_at', { count: 'exact' })
                .is('resolved_at', null).order('last_seen_at', { ascending: false }).limit(LIST_LIMIT),
        ]);
        for (const result of [jobs, keeper, purge, indexer, waiting, sent, failed, errors]) {
            if (result.error) throw result.error;
        }

        return NextResponse.json({
            success: true,
            runs: [
                { name: 'Emails and blockchain sync', every: 'Every 15 minutes', status: jobs.data?.status ?? null, at: jobs.data?.completed_at ?? null },
                { name: 'Credential storage renewal', every: 'Daily', status: keeper.data?.status ?? null, at: keeper.data?.completed_at ?? null },
                { name: 'Removal of old data', every: 'Daily', status: purge.data?.status ?? null, at: purge.data?.finished_at ?? null },
            ],
            syncedLedger: indexer.data?.last_ledger ?? null,
            email: {
                configured: emailProvider() !== null,
                waiting: waiting.count ?? 0,
                sent: sent.count ?? 0,
                failed: failed.count ?? 0,
                failures: (failed.data ?? []).map((job) => {
                    const payload = job.payload as { to?: string; subject?: string };
                    return {
                        id: job.id, to: payload.to ?? '', subject: payload.subject ?? '',
                        reason: job.error_log, at: job.updated_at,
                    };
                }),
            },
            errors: {
                total: errors.count ?? 0,
                items: (errors.data ?? []).map((row) => ({
                    id: row.fingerprint,
                    message: row.message,
                    where: typeof row.context?.context === 'string' ? row.context.context : null,
                    occurrences: row.occurrences,
                    firstSeenAt: row.first_seen_at,
                    lastSeenAt: row.last_seen_at,
                })),
            },
        });
    } catch (error) {
        captureException(error, { context: 'GET /api/admin/system' });
        return fail('Failed to load system status', 500);
    }
}

const actionSchema = z.discriminatedUnion('action', [
    z.object({ action: z.literal('retry_email'), id: z.uuid() }),
    z.object({ action: z.literal('resolve_error'), id: z.string().regex(/^[0-9a-f]{32}$/) }),
]);

/** Sends a failed email again, or marks an error as dealt with. */
export async function POST(request: NextRequest) {
    try {
        const refused = await guard(request);
        if (refused) return refused;

        const parsed = actionSchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return fail('Invalid request', 400);
        const { action, id } = parsed.data;

        const supabase = getServiceRoleClient();
        const now = new Date().toISOString();
        const { data, error } = action === 'retry_email'
            ? await supabase.from('jobs')
                // A new created_at gives the provider a new "send once" key.
                .update({ status: 'pending', attempts: 0, run_at: now, created_at: now, updated_at: now })
                .eq('id', id).eq('name', EMAIL_QUEUE).eq('status', 'failed').select('id')
            : await supabase.from('app_errors')
                .update({ resolved_at: now })
                .eq('fingerprint', id).is('resolved_at', null).select('fingerprint');
        if (error) throw error;
        if (!data?.length) return fail('This has already been handled. Reload the page.', 409);

        if (action === 'retry_email') sendQueuedEmailsSoon();
        return NextResponse.json({ success: true });
    } catch (error) {
        captureException(error, { context: 'POST /api/admin/system' });
        return fail('The change could not be saved', 500);
    }
}
