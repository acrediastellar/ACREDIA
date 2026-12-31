import { NextRequest, NextResponse } from 'next/server';
import { rpc } from '@stellar/stellar-sdk';
import { BACKGROUND_JOB } from '@/lib/backgroundJobs';
import { authorizeCronRequest } from '@/lib/cronAuth';
import { captureException, structuredLog } from '@/lib/debug';
import { runEmailQueue } from '@/lib/emailQueue';
import { runIndexer } from '@/lib/indexerRun';
import { allowHttpRpc } from '@/lib/rpcTransport';
import { runtimeConfig } from '@/lib/runtimeConfig';
import { getServiceRoleClient } from '@/lib/serverAuth';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

// Together well inside maxDuration, and the lock outlives the function.
const INDEXER_BUDGET_MS = 120_000;
const EMAIL_BUDGET_MS = 100_000;
const LOCK_SECONDS = 330;

type StepResult = { ok: true; summary: unknown } | { ok: false; error: string };

/** Runs one step on its own, so a failure does not stop the others. */
async function step(name: string, run: () => Promise<unknown>): Promise<StepResult> {
    try {
        return { ok: true, summary: await run() };
    } catch (error) {
        captureException(error, { context: `backgroundJobs.${name}` });
        return { ok: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
}

/**
 * Every 15 minutes (`schedules` in vercel.json): copies new blockchain events,
 * sends waiting emails and removes old history. One schedule for all three,
 * because the free hosting plan limits the number of runs a month (ADR 0014).
 */
export async function GET(request: NextRequest) {
    const runId = crypto.randomUUID();
    const auth = authorizeCronRequest(request);
    if (!auth.ok) {
        structuredLog('WARN', 'Rejected scheduled background jobs request', runId, { status: auth.status });
        return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const supabase = getServiceRoleClient();
    const { data: claimed, error: lockError } = await supabase.rpc('claim_job_lock', {
        p_job_name: BACKGROUND_JOB, p_run_id: runId, p_seconds: LOCK_SECONDS,
    });
    if (lockError) {
        captureException(new Error(`Job lock unavailable: ${lockError.message}`), { context: 'backgroundJobs.lock' });
        return NextResponse.json({ success: false, error: 'Background jobs could not start' }, { status: 500 });
    }
    // The other run is doing the same work.
    if (claimed !== true) return NextResponse.json({ success: true, skipped: 'already running' });

    try {
        const startedAt = Date.now();
        const indexer = await step('indexer', () => {
            const url = runtimeConfig.stellar.sorobanRpcUrl;
            return runIndexer({
                server: new rpc.Server(url, { allowHttp: allowHttpRpc(url) }),
                supabase,
                contractId: runtimeConfig.contracts.CREDENTIAL_NFT,
                deadline: Date.now() + INDEXER_BUDGET_MS,
            });
        });
        const notices = await step('notices', () =>
            runEmailQueue(supabase, { deadline: Date.now() + EMAIL_BUDGET_MS }));
        const purge = await step('purge', async () => {
            const { error } = await supabase.rpc('purge_background_history');
            if (error) throw new Error(`Old history could not be removed: ${error.message}`);
        });

        const steps = { indexer, notices, purge };
        const providerRefused = notices.ok && (notices.summary as { providerError: string | null }).providerError !== null;
        const failed = Object.values(steps).filter((result) => !result.ok).length;
        const status = failed === 0 && !providerRefused ? 'succeeded' : failed === 3 ? 'failed' : 'partial';

        const { error: logError } = await supabase.from('cron_run_log').insert({
            job_name: BACKGROUND_JOB, run_id: runId, status,
            summary: { ...steps, durationMs: Date.now() - startedAt },
            completed_at: new Date().toISOString(),
        });
        if (logError) {
            captureException(new Error(`Run could not be recorded: ${logError.message}`), { context: 'backgroundJobs.log' });
        }

        const ok = status === 'succeeded' && !logError;
        structuredLog(ok ? 'INFO' : 'ERROR', 'Background jobs finished', runId, { status, ...steps });
        return NextResponse.json({ success: ok, status, ...steps }, { status: ok ? 200 : 500 });
    } finally {
        const { error } = await supabase.rpc('release_job_lock', { p_job_name: BACKGROUND_JOB, p_run_id: runId });
        if (error) captureException(new Error(`Job lock not released: ${error.message}`), { context: 'backgroundJobs.lock' });
    }
}
