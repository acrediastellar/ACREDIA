'use client';

import { formatDistanceToNow } from 'date-fns';
import { Activity, Database, TimerReset, Zap } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

/** Human labels for the verification outcomes recorded in `verification_logs`. */
const RESULT_LABELS: Record<string, string> = {
    verified: 'Verified',
    revoked: 'Revoked',
    expired: 'Expired',
    not_found: 'Not found',
    mismatch: 'Hash mismatch',
    chain_unavailable: 'Chain unavailable',
    invalid_request: 'Invalid request',
    server_error: 'Server error',
};

// Ordered so the two expected outcomes lead and the failure modes follow.
const RESULT_ORDER = [
    'verified',
    'revoked',
    'expired',
    'not_found',
    'mismatch',
    'chain_unavailable',
    'invalid_request',
    'server_error',
];

/**
 * Breakdown of how public verification attempts resolved.
 *
 * The counts already ride along in `/api/admin/stats`; the overview used to
 * fetch and discard them (ACREDIA-STELLAR#225).
 */
export function VerificationOutcomes({
    counts,
    loading,
}: {
    counts: Record<string, number> | undefined;
    loading: boolean;
}) {
    const entries = RESULT_ORDER.filter((key) => key in (counts ?? {})).map(
        (key) => [key, counts?.[key] ?? 0] as const,
    );

    return (
        <Card className="gap-0 p-5">
            <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gold/12 text-gold">
                    <Activity className="h-5 w-5" />
                </span>
                <h2 className="text-sm font-semibold text-muted-foreground">
                    Verification outcomes
                </h2>
            </div>

            {loading ? (
                <Skeleton className="mt-5 h-24 w-full" />
            ) : entries.length === 0 ? (
                <p className="mt-5 text-sm text-muted-foreground">No verification attempts yet.</p>
            ) : (
                <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
                    {entries.map(([key, value]) => (
                        <div key={key} className="min-w-0">
                            <dt className="truncate text-xs text-muted-foreground">
                                {RESULT_LABELS[key] ?? key}
                            </dt>
                            <dd className="mt-0.5 text-lg font-bold tabular-nums text-foreground">
                                {value}
                            </dd>
                        </div>
                    ))}
                </dl>
            )}
        </Card>
    );
}

function formatSyncedAt(lastUpdated: string | null): string {
    if (!lastUpdated) return 'Not yet synced';
    const date = new Date(lastUpdated);
    if (Number.isNaN(date.getTime())) return 'Unknown';
    return `Synced ${formatDistanceToNow(date, { addSuffix: true })}`;
}

/**
 * Ledger position of the background indexer.
 *
 * Reported as-is with no staleness threshold — deciding what counts as "behind"
 * is a product call this screen is not the place to make.
 */
export function IndexerHealth({
    indexer,
    loading,
}: {
    indexer: { lastLedger: number | null; lastUpdated: string | null } | undefined;
    loading: boolean;
}) {
    return (
        <Card className="gap-0 p-5">
            <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <Database className="h-5 w-5" />
                </span>
                <h2 className="text-sm font-semibold text-muted-foreground">Indexer</h2>
            </div>

            {loading ? (
                <Skeleton className="mt-5 h-12 w-40" />
            ) : (
                <>
                    <p className="mt-5 text-2xl font-bold tabular-nums text-foreground">
                        {indexer?.lastLedger != null
                            ? `Ledger ${indexer.lastLedger.toLocaleString()}`
                            : 'Not running yet'}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                        {indexer?.lastLedger != null
                            ? formatSyncedAt(indexer.lastUpdated)
                            : 'Start the indexer so changes made outside this app are picked up.'}
                    </p>
                </>
            )}
        </Card>
    );
}

// ---------------------------------------------------------------------------
// Issue #229 — Rate limiter status panel
// ---------------------------------------------------------------------------

type RateLimiterMode = 'distributed' | 'in-memory-fallback' | 'in-memory-unconfigured';

const LIMITER_LABELS: Record<RateLimiterMode, string> = {
    distributed: 'Distributed (Upstash)',
    'in-memory-fallback': 'In-memory (Redis unreachable)',
    'in-memory-unconfigured': 'In-memory (not configured)',
};

const LIMITER_DESCRIPTIONS: Record<RateLimiterMode, string> = {
    distributed:
        'Rate limits are shared across all serverless instances via Upstash Redis.',
    'in-memory-fallback':
        'Upstash is configured but currently unreachable. Limits are per-instance for now.',
    'in-memory-unconfigured':
        'UPSTASH_REDIS_REST_URL / TOKEN are not set. Limits are per-instance and reset on cold start — set the Upstash variables to enable global rate limiting.',
};

const LIMITER_BADGE_CLASS: Record<RateLimiterMode, string> = {
    distributed: 'bg-success/12 text-success',
    'in-memory-fallback': 'bg-gold/12 text-gold',
    'in-memory-unconfigured': 'bg-destructive/10 text-destructive',
};

/**
 * Displays the active rate-limiting backend so admins can immediately see
 * whether distributed limiting is engaged or whether the deployment is running
 * with per-instance in-memory limits (Issue #229).
 */
export function RateLimiterStatus({
    mode,
    loading,
}: {
    mode: RateLimiterMode | undefined;
    loading: boolean;
}) {
    const safeMode: RateLimiterMode = mode ?? 'in-memory-unconfigured';

    return (
        <Card className="gap-0 p-5">
            <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <Zap className="h-5 w-5" />
                </span>
                <h2 className="text-sm font-semibold text-muted-foreground">Rate limiter</h2>
            </div>

            {loading ? (
                <Skeleton className="mt-5 h-12 w-40" />
            ) : (
                <>
                    <span
                        className={`mt-5 w-fit rounded-full px-3 py-1 text-xs font-semibold ${LIMITER_BADGE_CLASS[safeMode]}`}
                    >
                        {LIMITER_LABELS[safeMode]}
                    </span>
                    <p className="mt-2 text-xs text-muted-foreground">
                        {LIMITER_DESCRIPTIONS[safeMode]}
                    </p>
                </>
            )}
        </Card>
    );
}

export interface TtlKeeperInfo {
    lastRunAt: string | null;
    lastRunStatus: string | null;
    lastRunSummary: Record<string, unknown> | null;
}

/** Longer than a day plus slack: the keeper is scheduled daily. */
const KEEPER_STALE_MS = 36 * 60 * 60 * 1000;

/** At about five seconds a ledger. */
const LEDGERS_PER_DAY = 17_280;

/** What stopped the last run from being healthy, in words. */
function keeperProblems(summary: Record<string, unknown> | null): string[] {
    if (!summary) return [];
    const failed = Number(summary.bumpFailed ?? 0);
    const program = (summary.program ?? {}) as {
        renewal?: string;
        costXlm?: number | null;
        remainingLedgers?: number;
    };
    const daysLeft =
        typeof program.remainingLedgers === 'number'
            ? Math.floor(program.remainingLedgers / LEDGERS_PER_DAY)
            : null;
    return [
        program.renewal &&
            !['not_needed', 'renewed'].includes(program.renewal) &&
            `The contract itself was not renewed${
                program.renewal === 'too_expensive' && program.costXlm != null
                    ? `: it would cost ${Math.ceil(program.costXlm).toLocaleString()} XLM, above the limit`
                    : ''
            }.${daysLeft === null ? '' : ` At the last run it had about ${daysLeft} days left.`}`,
        summary.lowBalance === true && 'Its wallet is low on XLM.',
        failed > 0 && `${failed} ${failed === 1 ? 'credential was' : 'credentials were'} not renewed.`,
        summary.indexGap === true && 'Some credentials are missing from the database.',
        summary.capacityExceeded === true && 'There are more credentials than one run can renew.',
        typeof summary.error === 'string' && summary.error,
    ].filter((problem): problem is string => Boolean(problem));
}

/**
 * The daily job that keeps the contract and its credentials alive on-chain.
 * If it stops, entries are archived and verification starts to fail, so a
 * missed run has to be visible (Issue #281).
 */
export function KeeperHealth({
    keeper,
    loading,
}: {
    keeper: TtlKeeperInfo | undefined;
    loading: boolean;
}) {
    const ranAt = keeper?.lastRunAt ? new Date(keeper.lastRunAt) : null;
    const stale = ranAt ? Date.now() - ranAt.getTime() > KEEPER_STALE_MS : false;
    const healthy = Boolean(ranAt) && !stale && keeper?.lastRunStatus === 'succeeded';
    const problems = keeperProblems(keeper?.lastRunSummary ?? null);

    return (
        <Card className="gap-0 p-5">
            <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <TimerReset className="h-5 w-5" />
                </span>
                <h2 className="text-sm font-semibold text-muted-foreground">Storage renewal</h2>
            </div>

            {loading ? (
                <Skeleton className="mt-5 h-12 w-40" />
            ) : (
                <>
                    <p
                        className={`mt-5 text-2xl font-bold ${
                            healthy ? 'text-foreground' : 'text-warning'
                        }`}
                    >
                        {!ranAt
                            ? 'Not running yet'
                            : healthy
                              ? 'Healthy'
                              : stale
                                ? 'Overdue'
                                : 'Needs attention'}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                        {ranAt
                            ? `Last run ${formatDistanceToNow(ranAt, { addSuffix: true })}. `
                            : 'This daily job keeps credentials alive on-chain. '}
                        {!healthy && problems.join(' ')}
                    </p>
                </>
            )}
        </Card>
    );
}
