import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSupabase, type Tables } from './helpers/fakeSupabase';

const m = vi.hoisted(() => ({
    client: null as unknown, authorize: vi.fn(), emails: vi.fn(), indexer: vi.fn(), capture: vi.fn(),
}));
vi.mock('@/lib/serverAuth', () => ({ getServiceRoleClient: () => m.client }));
vi.mock('@/lib/cronAuth', () => ({ authorizeCronRequest: m.authorize }));
vi.mock('@/lib/emailQueue', () => ({ runEmailQueue: m.emails }));
vi.mock('@/lib/indexerRun', () => ({ runIndexer: m.indexer }));
vi.mock('@/lib/debug', () => ({ captureException: m.capture, structuredLog: vi.fn() }));
vi.mock('@/lib/runtimeConfig', () => ({
    runtimeConfig: { stellar: { sorobanRpcUrl: 'https://rpc.test' }, contracts: { CREDENTIAL_NFT: 'C1' }, isProduction: true },
}));

import { GET } from '@/app/api/cron/jobs/route';
import { backgroundJobsHealthy } from '@/lib/backgroundJobs';

let tables: Tables;
let calls: string[];
function database({ claimed = true }: { claimed?: boolean } = {}) {
    tables = { cron_run_log: [], maintenance_runs: [] };
    calls = [];
    m.client = createFakeSupabase(tables, {
        rpc: (name) => {
            calls.push(name);
            return { data: name === 'claim_job_lock' ? claimed : null, error: null };
        },
    }).client;
}
const run = () => GET(new NextRequest('http://localhost/api/cron/jobs'));

beforeEach(() => {
    vi.clearAllMocks();
    database();
    m.authorize.mockReturnValue({ ok: true });
    m.emails.mockResolvedValue({ sent: 1, providerError: null });
    m.indexer.mockResolvedValue({ events: 0 });
});

describe('GET /api/cron/jobs', () => {
    it('does nothing for a caller without the secret', async () => {
        m.authorize.mockReturnValue({ ok: false, status: 401, error: 'Unauthorized' });
        expect((await run()).status).toBe(401);
        expect(calls).toEqual([]);
        expect(m.emails).not.toHaveBeenCalled();
    });

    it('runs every step, records it and releases the lock', async () => {
        expect((await run()).status).toBe(200);
        expect(tables.cron_run_log).toMatchObject([{ job_name: 'background-jobs', status: 'succeeded' }]);
        expect(calls).toEqual(['claim_job_lock', 'purge_background_history', 'release_job_lock']);
    });

    it('still sends emails when the blockchain cannot be read', async () => {
        m.indexer.mockRejectedValue(new Error('RPC down'));
        expect((await run()).status).toBe(500);
        expect(m.emails).toHaveBeenCalled();
        expect(tables.cron_run_log[0].status).toBe('partial');
        expect(m.capture).toHaveBeenCalledWith(expect.any(Error), { context: 'backgroundJobs.indexer' });
        expect(calls).toContain('release_job_lock');
    });

    it('counts a refusing email provider as a problem', async () => {
        m.emails.mockResolvedValue({ sent: 0, providerError: 'bad key' });
        expect((await run()).status).toBe(500);
        expect(tables.cron_run_log[0].status).toBe('partial');
    });

    it('leaves the work to a run that is already going', async () => {
        database({ claimed: false });
        expect((await run()).status).toBe(200);
        expect(m.indexer).not.toHaveBeenCalled();
        expect(calls).toEqual(['claim_job_lock']);
    });
});

describe('backgroundJobsHealthy', () => {
    const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
    const seed = (jobs: { status: string; minutes: number } | null, keeperHours = 5, purgeHours = 5) => {
        tables.cron_run_log = [
            ...(jobs ? [{ job_name: 'background-jobs', status: jobs.status, completed_at: ago(jobs.minutes) }] : []),
            { job_name: 'ttl-keeper', status: 'partial', completed_at: ago(keeperHours * 60) },
        ];
        tables.maintenance_runs = [{ status: 'succeeded', finished_at: ago(purgeHours * 60) }];
    };

    it.each([
        ['everything ran on time', () => seed({ status: 'succeeded', minutes: 20 }), true],
        ['nothing has run yet', () => seed(null), false],
        ['the last run had a problem', () => seed({ status: 'partial', minutes: 5 }), false],
        ['the schedule stopped', () => seed({ status: 'succeeded', minutes: 90 }), false],
        ['the daily keeper stopped', () => seed({ status: 'succeeded', minutes: 5 }, 60), false],
        ['the daily purge stopped', () => seed({ status: 'succeeded', minutes: 5 }, 5, 60), false],
    ])('when %s', async (_name, prepare, healthy) => {
        prepare();
        expect(await backgroundJobsHealthy()).toBe(healthy);
    });
});
