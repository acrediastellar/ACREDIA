import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSupabase, type Tables } from './helpers/fakeSupabase';

const state = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/serverAuth', () => ({ getServiceRoleClient: () => state.client }));
vi.mock('@/lib/runtimeConfig', () => ({
    serverRuntimeConfig: { admin: { emailAllowlist: ['admin@acredia.test'] } },
    getRuntimeConfig: () => ({ debug: { enableLogs: false } }),
    getServerRuntimeConfig: () => ({ verification: { hashSecret: 'x' } }),
}));

import { captureException, setErrorSink } from '@/lib/debug';
import { errorFingerprint, redactText, registerErrorReports, saveError } from '@/lib/errorReports';

let tables: Tables;
let rpc: ReturnType<typeof createFakeSupabase>['client']['rpc'];

function database(isNew: boolean, error: unknown = null) {
    tables = { jobs: [] };
    const fake = createFakeSupabase(tables, { rpc: () => ({ data: isNew, error }) });
    state.client = fake.client;
    rpc = fake.client.rpc;
}

beforeEach(() => {
    database(true);
    vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
    setErrorSink(undefined);
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
});

describe('what is saved', () => {
    it('removes personal details and secrets', () => {
        const secret = `S${'A'.repeat(55)}`;
        const wallet = `G${'B'.repeat(55)}`;
        const text = redactText(
            `ada@uni.test ${secret} ${wallet} eyJhbGciOi.eyJzdWIi.c2ln Bearer abc123 https://x.test/reset?token=t1#k re_abcdefgh1234 ${'a1'.repeat(32)}`,
        );
        for (const leak of ['ada@', secret, wallet, 'eyJ', 'abc123', 't1', 're_abc', 'a1a1']) expect(text).not.toContain(leak);
        expect(text).toContain('https://x.test/reset');
    });

    it('groups the same fault for different people, and not different faults', () => {
        const id = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
        expect(errorFingerprint(`No row ${id} at 12`, undefined, 'a')).toBe(
            errorFingerprint(`No row ${id.replace(/3/g, '4')} at 99`, undefined, 'a'),
        );
        expect(errorFingerprint('x', undefined, 'a')).not.toBe(errorFingerprint('x', undefined, 'b'));
    });

    it('redacts the message, stack and context before they reach the database', async () => {
        await saveError({ message: 'bad ada@uni.test', stack: 'Error: ada@uni.test\n at f (x)', context: { context: 'GET /x', note: 'ada@uni.test' } });
        expect(JSON.stringify(vi.mocked(rpc).mock.calls)).not.toContain('ada@');
    });
});

describe('alerts', () => {
    it('emails the administrators about a new error', async () => {
        await saveError({ message: 'Boom', context: { context: 'GET /x' } });
        expect(tables.jobs).toHaveLength(1);
        expect(tables.jobs[0]).toMatchObject({ name: 'send_email', payload: { to: 'admin@acredia.test', type: 'alert' } });
        expect(tables.jobs[0].idempotency_key).not.toContain('admin@');
    });

    it('uses ALERT_EMAIL when it is set', async () => {
        vi.stubEnv('ALERT_EMAIL', 'ops@acredia.test, second@acredia.test');
        await saveError({ message: 'Boom' });
        expect(tables.jobs.map((row) => (row.payload as { to: string }).to)).toEqual(['ops@acredia.test', 'second@acredia.test']);
    });

    it('stays quiet about an error already reported', async () => {
        database(false);
        await saveError({ message: 'Boom' });
        expect(tables.jobs).toHaveLength(0);
    });

    it('sends at most five an hour', async () => {
        for (let i = 0; i < 8; i++) await saveError({ message: `Boom ${'x'.repeat(i)}` });
        expect(tables.jobs).toHaveLength(5);
    });
});

describe('captureException', () => {
    it('reaches the database once registered, with the message of a plain Supabase error', async () => {
        registerErrorReports();
        captureException({ message: 'relation is missing', code: '42P01' }, { context: 'GET /x' });
        await vi.waitFor(() => expect(rpc).toHaveBeenCalled());
        expect(vi.mocked(rpc).mock.calls[0][1]).toMatchObject({ p_message: 'relation is missing' });
    });

    it('never throws or reports itself when saving fails', async () => {
        database(true, { message: 'database down' });
        registerErrorReports();
        expect(() => captureException(new Error('Boom'))).not.toThrow();
        await vi.waitFor(() => expect(rpc).toHaveBeenCalled());
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(rpc).toHaveBeenCalledTimes(1);
    });
});
