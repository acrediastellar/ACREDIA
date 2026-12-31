import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSupabase, fakeId, type Row } from './helpers/fakeSupabase';

const mail = vi.hoisted(() => ({ send: vi.fn(), provider: vi.fn(), limit: vi.fn() }));
vi.mock('@/lib/email', () => ({ sendEmail: mail.send, emailProvider: mail.provider, emailDailyLimit: mail.limit }));
vi.mock('@/lib/serverAuth', () => ({ getServiceRoleClient: vi.fn() }));
const capture = vi.hoisted(() => vi.fn());
vi.mock('@/lib/debug', () => ({ captureException: capture }));

import { runEmailQueue } from '@/lib/emailQueue';

const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

function job(changes: Row = {}): Row {
    return {
        id: fakeId(), name: 'send_email', status: 'pending', attempts: 0, max_attempts: 5,
        run_at: ago(0.1), created_at: ago(0.1), updated_at: ago(0.1), locked_by: null, error_log: null,
        payload: {
            to: 'ada@uni.test', subject: 'New Credential Issued', type: 'issued', userId: null,
            payload: { studentName: 'Ada', institutionName: 'Uni', credentialUrl: 'https://a.test/c/1' },
        },
        ...changes,
    };
}

/** A database whose `next_job` claims as the real one does. */
function database(jobs: Row[], profiles: Row[] = []) {
    return createFakeSupabase({ jobs, profiles }, {
        rpc: (_name, args) => {
            const next = jobs.find((row) => row.status === 'pending' && String(row.run_at) <= new Date().toISOString());
            if (!next) return { data: [], error: null };
            Object.assign(next, { status: 'processing', attempts: Number(next.attempts) + 1, locked_by: args.worker_id });
            return { data: [{ ...next }], error: null };
        },
    }).client as never;
}

beforeEach(() => {
    vi.clearAllMocks();
    mail.provider.mockReturnValue('resend');
    mail.limit.mockReturnValue(100);
    mail.send.mockResolvedValue({ ok: true });
});

describe('runEmailQueue', () => {
    it('sends everything that is waiting', async () => {
        const jobs = [job(), job()];
        expect(await runEmailQueue(database(jobs))).toMatchObject({ sent: 2, failed: 0 });
        expect(jobs.map((row) => row.status)).toEqual(['completed', 'completed']);
        const [first, second] = mail.send.mock.calls.map(([message]) => message.idempotencyKey);
        expect(first).not.toBe(second);
    });

    it('leaves notices untouched while email is not set up', async () => {
        mail.provider.mockReturnValue(null);
        const jobs = [job()];
        expect(await runEmailQueue(database(jobs))).toMatchObject({ configured: false, sent: 0 });
        expect(jobs[0]).toMatchObject({ status: 'pending', attempts: 0 });
    });

    it('drops notices older than seven days, even before email is set up', async () => {
        mail.provider.mockReturnValue(null);
        const jobs = [job({ run_at: ago(24 * 8) }), job({ run_at: ago(24 * 6) })];
        expect((await runEmailQueue(database(jobs))).expired).toBe(1);
        expect(jobs.map((row) => row.status)).toEqual(['skipped', 'pending']);
    });

    it('waits longer after each failure, then gives up and reports it', async () => {
        mail.send.mockResolvedValue({ ok: false, reason: 'retry', error: 'busy' });
        const jobs = [job()];
        const waits: number[] = [];
        for (let attempt = 1; attempt <= 4; attempt++) {
            await runEmailQueue(database(jobs));
            expect(jobs[0]).toMatchObject({ status: 'pending', attempts: attempt, error_log: 'busy', locked_by: null });
            waits.push(Math.round((Date.parse(String(jobs[0].run_at)) - Date.now()) / 60_000));
            jobs[0].run_at = ago(0);
        }
        expect(waits).toEqual([5, 30, 120, 480]);
        expect(capture).not.toHaveBeenCalled();
        expect((await runEmailQueue(database(jobs))).failed).toBe(1);
        expect(jobs[0].status).toBe('failed');
        expect(capture).toHaveBeenCalledTimes(1);
    });

    it('fails an address that will never work at once', async () => {
        mail.send.mockResolvedValue({ ok: false, reason: 'rejected', error: 'no such mailbox' });
        const jobs = [job()];
        await runEmailQueue(database(jobs));
        expect(jobs[0].status).toBe('failed');
    });

    it('stops when the provider refuses us, without using up any notice’s attempts', async () => {
        mail.send.mockResolvedValue({ ok: false, reason: 'provider', error: 'bad key' });
        const jobs = [job(), job()];
        expect((await runEmailQueue(database(jobs))).providerError).toBe('bad key');
        expect(mail.send).toHaveBeenCalledTimes(1);
        expect(jobs.map((row) => [row.status, row.attempts])).toEqual([['pending', 0], ['pending', 0]]);
        expect(capture).toHaveBeenCalledTimes(1);
    });

    it('keeps to the daily limit, counting what was already sent', async () => {
        mail.limit.mockReturnValue(3);
        const jobs = [job({ status: 'completed' }), job({ status: 'completed' }), job(), job()];
        expect(await runEmailQueue(database(jobs))).toMatchObject({ sent: 1, limitReached: true });
        expect(jobs[3].status).toBe('pending');
    });

    it('respects a person who turned the emails off', async () => {
        const waiting = job();
        (waiting.payload as Row).userId = 'user-1';
        const profiles = [{ id: 'user-1', notification_preferences: { email_issued: false } }];
        expect((await runEmailQueue(database([waiting], profiles))).skipped).toBe(1);
        expect(mail.send).not.toHaveBeenCalled();
    });

    it('offers no preferences link to a student without an account', async () => {
        await runEmailQueue(database([job()]));
        expect(mail.send.mock.calls[0][0].html).not.toMatch(/unsubscribe|userId=null/);
    });
});
