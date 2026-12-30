import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asRole, connect } from './db';

/**
 * A password alone must not open staff data by asking the database directly,
 * around the app (migration 20270102000000_require_second_step.sql).
 */

const STUDENT = 'e1e1e1e1-0000-4000-8000-000000000001';
const ISSUER = 'e2e2e2e2-0000-4000-8000-000000000002';
const ADMIN = 'e3e3e3e3-0000-4000-8000-000000000003';
const UNI = 'e4e4e4e4-0000-4000-8000-000000000004';

let db: Client;

const count = (sub: string, table: string, aal: 'aal1' | 'aal2') =>
    asRole(
        db,
        'authenticated',
        sub,
        async (c) => (await c.query(`SELECT 1 FROM public.${table}`)).rowCount,
        undefined,
        aal,
    );

beforeAll(async () => {
    db = await connect();
    await db.query(
        `INSERT INTO auth.users (id, email) VALUES
            ($1, 'student@step.test'), ($2, 'issuer@step.test'), ($3, 'admin@step.test')
         ON CONFLICT (id) DO NOTHING`,
        [STUDENT, ISSUER, ADMIN],
    );
    await db.query(`UPDATE public.profiles SET role = 'admin' WHERE id = $1`, [ADMIN]);
    // Not verified, so the public issuer list does not show it.
    await db.query(
        `INSERT INTO public.institutions (id, name, email, status, verified)
         VALUES ($1, 'Step Uni', 'uni@step.test', 'pending', false) ON CONFLICT (id) DO NOTHING`,
        [UNI],
    );
    await db.query(
        `INSERT INTO public.institution_users (institution_id, auth_user_id, role, status)
         VALUES ($1, $2, 'issuer', 'active')`,
        [UNI, ISSUER],
    );
    await db.query(
        `INSERT INTO public.students (institution_id, auth_user_id, name, email)
         VALUES ($1, $2, 'Sam Step', 'student@step.test')`,
        [UNI, STUDENT],
    );
});

afterAll(async () => {
    await db?.query('DELETE FROM public.students WHERE institution_id = $1', [UNI]);
    await db?.query('DELETE FROM public.institutions WHERE id = $1', [UNI]);
    await db?.end();
});

describe('institution staff', () => {
    it('read their students only after the second step', async () => {
        expect(await count(ISSUER, 'students', 'aal1')).toBe(0);
        expect(await count(ISSUER, 'students', 'aal2')).toBe(1);
    });

    it('can always see their own membership, so the app knows to ask', async () => {
        expect(await count(ISSUER, 'institution_users', 'aal1')).toBe(1);
        expect(await count(ISSUER, 'profiles', 'aal1')).toBe(1);
    });
});

describe('administrators', () => {
    it.each(['students', 'admin_audit_logs', 'institution_users'])(
        'read nobody else in %s with a password alone',
        async (table) => {
            expect(await count(ADMIN, table, 'aal1')).toBe(0);
        },
    );

    it('read everything after the second step', async () => {
        expect(await count(ADMIN, 'students', 'aal2')).toBeGreaterThan(0);
        expect(await count(ADMIN, 'profiles', 'aal2')).toBeGreaterThan(1);
        expect(await count(ADMIN, 'profiles', 'aal1')).toBe(1);
    });
});

it('students still read their own record with a password', async () => {
    expect(await count(STUDENT, 'students', 'aal1')).toBe(1);
});
