import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asRole, connect, expectPermissionDenied } from './db';

/** Who a staff wallet belongs to is read and written only by the server (docs/decisions/0015). */

const OWNER = 'e1e1e1e1-0000-4000-8000-000000000001';
const STAFF = 'e2e2e2e2-0000-4000-8000-000000000002';
const UNI = 'e3e3e3e3-0000-4000-8000-000000000003';
const WALLET = `G${'A'.repeat(55)}`;

let db: Client;

beforeAll(async () => {
    db = await connect();
    await db.query(
        `INSERT INTO auth.users (id, email) VALUES ($1, 'owner@staff.test'), ($2, 'staff@staff.test')
         ON CONFLICT (id) DO NOTHING`,
        [OWNER, STAFF],
    );
    await db.query(
        `INSERT INTO public.institutions (id, name, email, status, verified)
         VALUES ($1, 'Staff Uni', 'uni@staff.test', 'verified', true) ON CONFLICT (id) DO NOTHING`,
        [UNI],
    );
    await db.query(
        `INSERT INTO public.institution_users (institution_id, auth_user_id, role, status)
         VALUES ($1, $2, 'owner', 'active'), ($1, $3, 'issuer', 'active')`,
        [UNI, OWNER, STAFF],
    );
    await db.query(
        `INSERT INTO public.institution_staff_wallets (institution_id, wallet_address, auth_user_id)
         VALUES ($1, $2, $3)`,
        [UNI, WALLET, STAFF],
    );
});

afterAll(async () => {
    await db?.query('DELETE FROM public.institutions WHERE id = $1', [UNI]);
    await db?.query('DELETE FROM auth.users WHERE id = ANY($1)', [[OWNER, STAFF]]);
    await db?.end();
});

const insert = (wallet: string, user: string) => (c: Client) =>
    c.query(
        `INSERT INTO public.institution_staff_wallets (institution_id, wallet_address, auth_user_id)
         VALUES ($1, $2, $3)`,
        [UNI, wallet, user],
    );

describe('institution_staff_wallets', () => {
    it.each([['anon', null], ['authenticated', OWNER], ['authenticated', STAFF]] as const)(
        'is closed to the browser (%s)',
        async (role, user) => {
            await expectPermissionDenied(
                asRole(db, role, user, (c) => c.query('SELECT 1 FROM public.institution_staff_wallets')),
            );
            await expectPermissionDenied(asRole(db, role, user, insert(`G${'B'.repeat(55)}`, STAFF)));
        },
    );

    it('is open to the server', async () => {
        const { rows } = await asRole(db, 'service_role', null, (c) =>
            c.query('SELECT auth_user_id FROM public.institution_staff_wallets WHERE institution_id = $1', [UNI]),
        );
        expect(rows).toEqual([{ auth_user_id: STAFF }]);
    });

    it('gives a wallet to one person, and a person more than one wallet', async () => {
        await expect(asRole(db, 'service_role', null, insert(WALLET, OWNER))).rejects.toMatchObject({ code: '23505' });
        await asRole(db, 'service_role', null, insert(`G${'C'.repeat(55)}`, STAFF));
        await expect(asRole(db, 'service_role', null, insert('not-a-wallet', STAFF))).rejects.toMatchObject({
            code: '23514',
        });
    });

    it('goes when the account is deleted', async () => {
        const left = await asRole(
            db,
            'service_role',
            null,
            (c) => c.query('SELECT 1 FROM public.institution_staff_wallets WHERE institution_id = $1', [UNI]),
            async (c) => {
                await c.query('DELETE FROM auth.users WHERE id = $1', [STAFF]);
            },
        );
        expect(left.rowCount).toBe(0);
    });
});
