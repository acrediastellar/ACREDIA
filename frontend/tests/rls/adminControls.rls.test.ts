import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { asRole, connect, expectPermissionDenied } from './db';

const institutionId = randomUUID();
let db: Client;

beforeAll(async () => {
    db = await connect();
    await db.query(
        `INSERT INTO public.institutions (id, name, email) VALUES ($1, 'Counted', 'counted@rls.test')`,
        [institutionId],
    );
    await db.query(
        `INSERT INTO public.credentials (token_id, institution_id, blockchain_hash, metadata, revoked)
         VALUES ('rls-count-1', $1, 'x', '{}', false), ('rls-count-2', $1, 'x', '{}', true)`,
        [institutionId],
    );
});

afterAll(async () => {
    await db.end();
});

it('counts all and unrevoked credentials per institution', async () => {
    const { rows } = await db.query(
        'SELECT total::int, active::int FROM public.admin_credential_counts() WHERE institution_id = $1',
        [institutionId],
    );
    expect(rows).toEqual([{ total: 2, active: 1 }]);
});

it.each(['anon', 'authenticated'] as const)('%s cannot read the totals', async (role) => {
    await asRole(db, role, null, () =>
        expectPermissionDenied(db.query('SELECT * FROM public.admin_credential_counts()')),
    );
});

it('accepts the new admin actions in the audit log, and still rejects unknown ones', async () => {
    await db.query('BEGIN');
    try {
        await db.query(`INSERT INTO public.admin_audit_logs (action) VALUES ('suspend_institution'), ('pause_contract')`);
        await expect(
            db.query(`INSERT INTO public.admin_audit_logs (action) VALUES ('made_up')`),
        ).rejects.toThrow(/admin_audit_logs_action_check/);
    } finally {
        await db.query('ROLLBACK');
    }
});
