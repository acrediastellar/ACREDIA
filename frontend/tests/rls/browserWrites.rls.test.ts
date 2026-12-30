import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asRole, connect, expectPermissionDenied } from './db';

/**
 * Browser sessions only read the database; every write goes through a server
 * route (migration 20270101000000_lock_down_browser_writes.sql).
 */

const STUDENT = 'd1d1d1d1-0000-4000-8000-000000000001';
const ISSUER = 'd2d2d2d2-0000-4000-8000-000000000002';
const ADMIN = 'd3d3d3d3-0000-4000-8000-000000000003';
const UNI = 'd4d4d4d4-0000-4000-8000-000000000004';

let db: Client;

beforeAll(async () => {
    db = await connect();
    await db.query(
        `INSERT INTO auth.users (id, email) VALUES
            ($1, 'student@writes.test'), ($2, 'issuer@writes.test'), ($3, 'admin@writes.test')
         ON CONFLICT (id) DO NOTHING`,
        [STUDENT, ISSUER, ADMIN],
    );
    await db.query(`UPDATE public.profiles SET role = 'admin' WHERE id = $1`, [ADMIN]);
    await db.query(
        `INSERT INTO public.institutions (id, name, email, status, verified)
         VALUES ($1, 'Writes Uni', 'uni@writes.test', 'verified', true) ON CONFLICT (id) DO NOTHING`,
        [UNI],
    );
    await db.query(
        `INSERT INTO public.institution_users (institution_id, auth_user_id, role, status)
         VALUES ($1, $2, 'issuer', 'active')`,
        [UNI, ISSUER],
    );
});

afterAll(async () => {
    await db?.query('DELETE FROM public.institutions WHERE id = $1', [UNI]);
    await db?.end();
});

describe('profiles', () => {
    // Invitations and contact changes find accounts by this email, so a user
    // who could rewrite it could be handed someone else's invitation.
    it('refuses a user changing the email on their own profile', async () => {
        await expectPermissionDenied(
            asRole(db, 'authenticated', STUDENT, (c) =>
                c.query(`UPDATE public.profiles SET email = 'victim@writes.test' WHERE id = $1`, [STUDENT]),
            ),
        );
    });

    it('still lets a user read their own profile, and only theirs', async () => {
        const { rows } = await asRole(db, 'authenticated', STUDENT, (c) =>
            c.query('SELECT id FROM public.profiles'),
        );
        expect(rows).toEqual([{ id: STUDENT }]);
    });
});

describe('api_keys', () => {
    it('refuses an issuer adding a key without the server', async () => {
        await expectPermissionDenied(
            asRole(db, 'authenticated', ISSUER, (c) =>
                c.query(
                    `INSERT INTO public.api_keys (institution_id, name, key_prefix, key_hash)
                     VALUES ($1, 'x', 'x', 'x')`,
                    [UNI],
                ),
            ),
        );
    });

    it('never shows key hashes to a browser', async () => {
        await expectPermissionDenied(
            asRole(db, 'authenticated', ISSUER, (c) => c.query('SELECT key_hash FROM public.api_keys')),
        );
    });
});

describe('every table', () => {
    it('gives browser roles no privilege beyond reading', async () => {
        const { rows } = await db.query(
            `SELECT grantee, table_name, privilege_type FROM information_schema.role_table_grants
             WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated', 'PUBLIC')
               AND privilege_type <> 'SELECT'`,
        );
        expect(rows).toEqual([]);
    });

    it('refuses an admin session writing around the server and its audit log', async () => {
        await expectPermissionDenied(
            asRole(db, 'authenticated', ADMIN, (c) =>
                c.query(`UPDATE public.institution_users SET role = 'owner' WHERE auth_user_id = $1`, [ISSUER]),
            ),
        );
    });

    it('starts new tables without browser write access', async () => {
        await db.query('BEGIN');
        try {
            await db.query('CREATE TABLE public.future_table (id int)');
            const { rows } = await db.query(
                `SELECT has_table_privilege(r, 'public.future_table', p) AS allowed
                 FROM unnest(ARRAY['anon', 'authenticated']) r,
                      unnest(ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p`,
            );
            expect(rows.some((row: { allowed: boolean }) => row.allowed)).toBe(false);
        } finally {
            await db.query('ROLLBACK');
        }
    });
});

describe('server writes', () => {
    it('keep working for the service role', async () => {
        const result = await asRole(db, 'service_role', null, (c) =>
            c.query(`UPDATE public.profiles SET full_name = 'New Name' WHERE id = $1`, [STUDENT]),
        );
        expect(result.rowCount).toBe(1);
    });
});
