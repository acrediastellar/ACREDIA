import { getServiceRoleClient } from './serverAuth';

/** The scheduled run that sends emails and copies blockchain events (ADR 0014). */
export const BACKGROUND_JOB = 'background-jobs';

/** It runs every 15 minutes, up to 15 minutes late on the current plan. */
const JOBS_LATE_AFTER_MINUTES = 60;
/** The keeper and the purge run once a day. */
const DAILY_LATE_AFTER_HOURS = 50;

const HEALTH_TIMEOUT_MS = 3_000;

const isRecent = (timestamp: string | null | undefined, maxAgeMs: number) =>
    Boolean(timestamp) && Date.now() - Date.parse(timestamp as string) <= maxAgeMs;

/** Whether every scheduled job ran when it should have, and the last background run worked. */
export async function backgroundJobsHealthy(): Promise<boolean> {
    const supabase = getServiceRoleClient();
    const signal = AbortSignal.timeout(HEALTH_TIMEOUT_MS);
    const latestRun = (job: string) =>
        supabase.from('cron_run_log').select('status, completed_at').eq('job_name', job)
            .order('completed_at', { ascending: false }).limit(1).abortSignal(signal).maybeSingle();

    const [jobs, keeper, purge] = await Promise.all([
        latestRun(BACKGROUND_JOB),
        latestRun('ttl-keeper'),
        supabase.from('maintenance_runs').select('finished_at').eq('status', 'succeeded')
            .order('finished_at', { ascending: false }).limit(1).abortSignal(signal).maybeSingle(),
    ]);
    if (jobs.error || keeper.error || purge.error) return false;

    return (
        jobs.data?.status === 'succeeded' &&
        isRecent(jobs.data.completed_at, JOBS_LATE_AFTER_MINUTES * 60_000) &&
        isRecent(keeper.data?.completed_at, DAILY_LATE_AFTER_HOURS * 3_600_000) &&
        isRecent(purge.data?.finished_at, DAILY_LATE_AFTER_HOURS * 3_600_000)
    );
}
