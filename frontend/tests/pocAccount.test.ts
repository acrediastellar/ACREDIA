import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSupabase, type Tables } from './helpers/fakeSupabase';

vi.mock('../src/lib/serverAuth', () => ({
    isTrustedAdminEmail: (email: string) => email === 'boss@acredia.test',
}));

import { provisionPocAccount } from '../src/lib/pocAccount';

/** An account that already exists, whose role must not be overwritten by accident. */
describe('provisionPocAccount', () => {
    let tables: Tables;
    beforeEach(() => {
        tables = { profiles: [], students: [], institution_users: [] };
    });

    const provision = (email: string, institutionId?: string) => {
        const db = createFakeSupabase(tables);
        Object.assign(db.client.auth.admin, {
            createUser: vi.fn(async () => ({
                data: { user: null },
                error: { message: 'A user with this email address has already been registered' },
            })),
            listUsers: vi.fn(async () => ({ data: { users: [{ id: 'u1', email }] }, error: null })),
        });
        return provisionPocAccount(db.client, { email, name: 'Pat', institutionId }, 'req');
    };

    it('refuses an allowlisted administrator before touching any account', async () => {
        await expect(provision('boss@acredia.test')).rejects.toMatchObject({ status: 409 });
        expect(tables.profiles).toHaveLength(0);
    });

    it.each([
        ['an administrator', { profiles: [{ id: 'u1', role: 'admin' }] }, /administrator/],
        ['a student profile', { profiles: [{ id: 'u1', role: 'student' }] }, /student/],
        ['a claimed student record', { students: [{ id: 's1', auth_user_id: 'u1' }] }, /student/],
        [
            'another institution’s team',
            { institution_users: [{ auth_user_id: 'u1', institution_id: 'other', status: 'active' }] },
            /another institution/,
        ],
    ])('refuses %s and leaves the account as it was', async (_name, seed, message) => {
        Object.assign(tables, seed);
        const before = structuredClone(tables.profiles);

        await expect(provision('pat@x.test', 'mine')).rejects.toThrow(message);
        expect(tables.profiles).toEqual(before);
    });

    it('accepts a colleague from the same institution', async () => {
        tables.institution_users = [{ auth_user_id: 'u1', institution_id: 'mine', status: 'active' }];
        await expect(provision('pat@x.test', 'mine')).resolves.toBe('u1');
    });
});
