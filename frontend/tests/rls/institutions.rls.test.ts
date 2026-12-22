import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asRole, connect, expectPermissionDenied } from './db';

/**
 * Browser access to public.institutions
 * (migration 20261222000000_lock_down_institutions.sql).
 */

const VERIFIED = 'c1c1c1c1-0000-4000-8000-000000000001';
const PENDING = 'c2c2c2c2-0000-4000-8000-000000000002';
const STAFF_USER = 'c3c3c3c3-0000-4000-8000-000000000003'; // issuer-role member of PENDING
const STUDENT_USER = 'c4c4c4c4-0000-4000-8000-000000000004'; // member of nothing
const ADMIN_USER = 'c5c5c5c5-0000-4000-8000-000000000005';

const PUBLIC_COLUMNS = 'id, name, wallet_address, verified, status, authorization_tx_hash, created_at';
const PRIVATE_COLUMNS = ['internal_notes', 'email', 'poc_name', 'created_by_admin_id'];

let db: Client;

beforeAll(async () => {
    db = await connect();
    await db.query(
        `INSERT INTO auth.users (id, email) VALUES
            ($1, 'staff@pending.test'), ($2, 'student@nowhere.test'), ($3, 'admin@institutions.test')
         ON CONFLICT (id) DO NOTHING`,
        [STAFF_USER, STUDENT_USER, ADMIN_USER],
    );
    await db.query(`UPDATE public.profiles SET role = 'admin' WHERE id = $1`, [ADMIN_USER]);
    await db.query(
        `INSERT INTO public.institutions (id, name, email, status, verified, internal_notes) VALUES
            ($1, 'Verified Uni', 'v@inst.test', 'verified', true, 'private'),
            ($2, 'Pending Uni', 'p@inst.test', 'pending', false, 'private')
         ON CONFLICT (id) DO NOTHING`,
        [VERIFIED, PENDING],
    );
    await db.query(
        `INSERT INTO public.institution_users (institution_id, auth_user_id, role, status)
         VALUES ($1, $2, 'issuer', 'active')`,
        [PENDING, STAFF_USER],
    );
});

afterAll(async () => {
    await db?.query('DELETE FROM public.institutions WHERE id = ANY($1)', [[VERIFIED, PENDING]]);
    await db?.end();
});

const visibleIds = async (role: 'anon' | 'authenticated', user: string | null) => {
    const { rows } = await asRole(db, role, user, (c) =>
        c.query(`SELECT ${PUBLIC_COLUMNS} FROM public.institutions WHERE id = ANY($1) ORDER BY id`, [
            [VERIFIED, PENDING],
        ]),
    );
    return rows.map((row: { id: string }) => row.id);
};

describe('institutions: no browser role can write', () => {
    it.each([
        ['an issuer verifying their own institution', STAFF_USER],
        ['an admin session', ADMIN_USER],
    ])('refuses %s', async (_label, user) => {
        await expectPermissionDenied(
            asRole(db, 'authenticated', user, (c) =>
                c.query(`UPDATE public.institutions SET verified = true, status = 'verified' WHERE id = $1`, [PENDING]),
            ),
        );
    });

    it('refuses inserting and deleting', async () => {
        await expectPermissionDenied(
            asRole(db, 'authenticated', STAFF_USER, (c) =>
                c.query(`INSERT INTO public.institutions (name, email) VALUES ('Fake', 'fake@inst.test')`),
            ),
        );
        await expectPermissionDenied(
            asRole(db, 'authenticated', STAFF_USER, (c) =>
                c.query('DELETE FROM public.institutions WHERE id = $1', [PENDING]),
            ),
        );
    });
});

describe('institutions: private columns are never readable', () => {
    it.each(PRIVATE_COLUMNS)('refuses %s to every browser role', async (column) => {
        for (const [role, user] of [
            ['anon', null],
            ['authenticated', STUDENT_USER],
            ['authenticated', STAFF_USER],
        ] as const) {
            await expectPermissionDenied(
                asRole(db, role, user, (c) => c.query(`SELECT ${column} FROM public.institutions`)),
            );
        }
    });
});

describe('institutions: who sees which rows', () => {
    it('shows only verified institutions to the public and to unrelated users', async () => {
        expect(await visibleIds('anon', null)).toEqual([VERIFIED]);
        expect(await visibleIds('authenticated', STUDENT_USER)).toEqual([VERIFIED]);
    });

    it('also shows members their own pending institution, and admins everything', async () => {
        expect(await visibleIds('authenticated', STAFF_USER)).toEqual([VERIFIED, PENDING]);
        expect(await visibleIds('authenticated', ADMIN_USER)).toEqual([VERIFIED, PENDING]);
    });
});
