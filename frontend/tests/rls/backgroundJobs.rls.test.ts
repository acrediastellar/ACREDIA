import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asRole, connect, expectPermissionDenied } from './db';

/**
 * Background jobs and saved errors
 * (migration 20270103000000_background_jobs.sql, ADR 0014).
 */

let db: Client;

beforeAll(async () => {
    db = await connect();
});

afterAll(async () => {
    await db.end();
});

const service = <T>(fn: (client: Client) => Promise<T>, setup?: (client: Client) => Promise<void>) =>
    asRole(db, 'service_role', null, fn, setup);

async function addJob(client: Client, columns: Record<string, unknown>): Promise<string> {
    const row = { name: 'rls_queue', payload: '{}', ...columns };
    const keys = Object.keys(row);
    const { rows } = await client.query(
        `INSERT INTO public.jobs (${keys.join(', ')})
         VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
        Object.values(row),
    );
    return rows[0].id;
}

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const daysAgo = (days: number) => minutesAgo(days * 24 * 60);

describe('next_job', () => {
    it('counts one attempt per claim', async () => {
        await service(async (c) => {
            await addJob(c, {});
            const { rows } = await c.query("SELECT * FROM public.next_job('rls_queue', 'w1')");
            expect(rows[0]).toMatchObject({ status: 'processing', attempts: 1, locked_by: 'w1' });
        });
    });

    it('hands out a job again when the run that held it died', async () => {
        await service(async (c) => {
            const id = await addJob(c, {
                status: 'processing', attempts: 1, locked_by: 'dead', locked_at: minutesAgo(30),
            });
            const { rows } = await c.query("SELECT * FROM public.next_job('rls_queue', 'w2')");
            expect(rows[0]).toMatchObject({ id, attempts: 2, locked_by: 'w2' });
        });
    });

    it('leaves a job alone while its run may still be working', async () => {
        await service(async (c) => {
            await addJob(c, {
                status: 'processing', attempts: 1, locked_by: 'busy', locked_at: minutesAgo(2),
            });
            const { rows } = await c.query("SELECT * FROM public.next_job('rls_queue', 'w2')");
            expect(rows).toHaveLength(0);
        });
    });

    it('fails an interrupted job that has no attempts left', async () => {
        await service(async (c) => {
            const id = await addJob(c, {
                status: 'processing', attempts: 3, max_attempts: 3, locked_at: minutesAgo(30),
            });
            const claimed = await c.query("SELECT * FROM public.next_job('rls_queue', 'w2')");
            expect(claimed.rows).toHaveLength(0);
            const { rows } = await c.query('SELECT status, error_log FROM public.jobs WHERE id = $1', [id]);
            expect(rows[0].status).toBe('failed');
            expect(rows[0].error_log).toMatch(/interrupted/i);
        });
    });
});

describe('job lock', () => {
    const A = '11111111-aaaa-4aaa-8aaa-111111111111';
    const B = '22222222-bbbb-4bbb-8bbb-222222222222';
    const claim = async (c: Client, run: string) =>
        (await c.query("SELECT public.claim_job_lock('rls-lock', $1, 300) AS ok", [run])).rows[0].ok;

    it('lets one run in at a time, and the next after release', async () => {
        await service(async (c) => {
            expect(await claim(c, A)).toBe(true);
            expect(await claim(c, B)).toBe(false);
            // Only the holder can release it.
            await c.query("SELECT public.release_job_lock('rls-lock', $1)", [B]);
            expect(await claim(c, B)).toBe(false);
            await c.query("SELECT public.release_job_lock('rls-lock', $1)", [A]);
            expect(await claim(c, B)).toBe(true);
        });
    });

    it('expires when a run dies holding it', async () => {
        await service(async (c) => {
            expect(await claim(c, A)).toBe(true);
            await c.query("UPDATE public.ttl_keeper_lock SET locked_until = now() - interval '1 second' WHERE job_name = 'rls-lock'");
            expect(await claim(c, B)).toBe(true);
        });
    });
});

describe('record_app_error', () => {
    const record = async (c: Client, fingerprint = 'fp-1') =>
        (
            await c.query(
                `SELECT public.record_app_error($1, 'Boom', 'at x', '{"context":"GET /api/x"}'::jsonb) AS alert`,
                [fingerprint],
            )
        ).rows[0].alert;

    it('groups repeats and asks for an alert only the first time', async () => {
        await service(async (c) => {
            expect(await record(c)).toBe(true);
            expect(await record(c)).toBe(false);
            const { rows } = await c.query("SELECT occurrences FROM public.app_errors WHERE fingerprint = 'fp-1'");
            expect(rows).toEqual([{ occurrences: 2 }]);
        });
    });

    it('reopens and alerts again when a resolved error comes back', async () => {
        await service(async (c) => {
            await record(c);
            await c.query("UPDATE public.app_errors SET resolved_at = now() WHERE fingerprint = 'fp-1'");
            expect(await record(c)).toBe(true);
            const { rows } = await c.query("SELECT resolved_at FROM public.app_errors WHERE fingerprint = 'fp-1'");
            expect(rows[0].resolved_at).toBeNull();
        });
    });
});

describe('purge_background_history', () => {
    it('removes finished jobs, old runs and old errors, and nothing still waiting', async () => {
        await service(async (c) => {
            const oldDone = await addJob(c, { status: 'completed', updated_at: daysAgo(31) });
            const oldWaiting = await addJob(c, { status: 'pending', updated_at: daysAgo(31) });
            const recent = await addJob(c, { status: 'completed', updated_at: daysAgo(5) });
            const skipped = await addJob(c, { status: 'skipped', updated_at: daysAgo(31) });
            await c.query('SELECT public.purge_background_history()');
            const { rows } = await c.query('SELECT id FROM public.jobs WHERE id = ANY($1)', [
                [oldDone, oldWaiting, recent, skipped],
            ]);
            expect(rows.map((row) => row.id).sort()).toEqual([oldWaiting, recent].sort());
        });
    });

    it('keeps the latest run of each job, which holds the keeper position', async () => {
        await service(async (c) => {
            await c.query(
                `INSERT INTO public.cron_run_log (run_id, job_name, status, completed_at) VALUES
                    (gen_random_uuid(), 'rls-job', 'succeeded', now() - interval '60 days'),
                    (gen_random_uuid(), 'rls-job', 'succeeded', now() - interval '50 days')`,
            );
            await c.query('SELECT public.purge_background_history()');
            const { rows } = await c.query("SELECT 1 FROM public.cron_run_log WHERE job_name = 'rls-job'");
            expect(rows).toHaveLength(1);
        });
    });
});

describe('who can reach them', () => {
    for (const role of ['anon', 'authenticated'] as const) {
        it(`${role} can call none of the functions and read no errors`, async () => {
            for (const sql of [
                "SELECT public.claim_job_lock('x', gen_random_uuid(), 60)",
                "SELECT public.release_job_lock('x', gen_random_uuid())",
                "SELECT public.record_app_error('x', 'x', null, '{}'::jsonb)",
                'SELECT public.purge_background_history()',
                'SELECT * FROM public.app_errors',
            ]) {
                await asRole(db, role, null, (c) => expectPermissionDenied(c.query(sql)));
            }
        });
    }
});
