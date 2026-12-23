import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSupabase, type Tables } from './helpers/fakeSupabase';

/**
 * The institution receives a student's set-up link, and the link signs in to the
 * account. So an institution must never get one for an account somebody else owns.
 */

const { isTrustedAdminEmail } = vi.hoisted(() => ({ isTrustedAdminEmail: vi.fn(() => false) }));
vi.mock('../src/lib/serverAuth', () => ({ isTrustedAdminEmail }));

import { provisionStudentAccount, StudentAccountError } from '../src/lib/studentAccount';

interface AuthUser {
    id: string;
    email: string;
    last_sign_in_at?: string;
}

let tables: Tables;
let users: AuthUser[];

function client() {
    const fake = createFakeSupabase(tables).client;
    const admin = {
        createUser: vi.fn(async ({ email }: { email: string }) => {
            if (users.some((user) => user.email === email)) {
                return { data: { user: null }, error: { message: 'User already registered' } };
            }
            const user = { id: `new-${email}`, email };
            users.push(user);
            return { data: { user }, error: null };
        }),
        listUsers: vi.fn(async () => ({ data: { users }, error: null })),
        getUserById: vi.fn(async (id: string) => ({
            data: { user: users.find((user) => user.id === id) ?? null },
            error: null,
        })),
    };
    return Object.assign(fake, { auth: { admin } }) as never;
}

const student = (overrides: Record<string, unknown> = {}) => ({
    name: 'Meera',
    email: 'meera@student.test',
    auth_user_id: null,
    invited_at: null,
    invite_accepted_at: null,
    ...overrides,
});

beforeEach(() => {
    isTrustedAdminEmail.mockReturnValue(false);
    tables = { profiles: [] };
    users = [];
});

describe('provisionStudentAccount', () => {
    it('creates a student login for a new email', async () => {
        const id = await provisionStudentAccount(client(), student());
        expect(id).toBe('new-meera@student.test');
        expect(tables.profiles[0]).toMatchObject({ id, role: 'student', full_name: 'Meera' });
    });

    it.each(['admin', 'institution'])(
        'refuses the email of an existing %s account and leaves its role alone',
        async (role) => {
            users = [{ id: 'victim', email: 'meera@student.test' }];
            tables.profiles = [{ id: 'victim', role, full_name: 'Victim' }];

            await expect(provisionStudentAccount(client(), student())).rejects.toThrow(
                StudentAccountError,
            );
            expect(tables.profiles).toEqual([{ id: 'victim', role, full_name: 'Victim' }]);
        },
    );

    it('refuses an administrator email even before that account exists', async () => {
        isTrustedAdminEmail.mockReturnValue(true);
        await expect(provisionStudentAccount(client(), student())).rejects.toThrow(/another Acredia account/);
        expect(users).toEqual([]);
    });

    it('refuses an account that has no profile', async () => {
        users = [{ id: 'unknown', email: 'meera@student.test' }];
        await expect(provisionStudentAccount(client(), student())).rejects.toThrow(StudentAccountError);
    });

    it('refuses a student login its owner already uses', async () => {
        users = [{ id: 's', email: 'meera@student.test', last_sign_in_at: '2026-12-01T00:00:00Z' }];
        tables.profiles = [{ id: 's', role: 'student' }];
        await expect(provisionStudentAccount(client(), student())).rejects.toThrow(StudentAccountError);
        await expect(
            provisionStudentAccount(client(), student({ auth_user_id: 's' })),
        ).rejects.toThrow(StudentAccountError);
    });

    it('refuses once the student has set up the account', async () => {
        users = [{ id: 's', email: 'meera@student.test' }];
        tables.profiles = [{ id: 's', role: 'student' }];
        await expect(
            provisionStudentAccount(
                client(),
                student({
                    auth_user_id: 's',
                    invited_at: '2026-12-01T00:00:00Z',
                    invite_accepted_at: '2026-12-02T00:00:00Z',
                }),
            ),
        ).rejects.toThrow(/already set up/);
    });

    it('allows a new link when the student opened the first one but did not finish', async () => {
        users = [{ id: 's', email: 'meera@student.test', last_sign_in_at: '2026-12-01T00:00:00Z' }];
        tables.profiles = [{ id: 's', role: 'student' }];
        await expect(
            provisionStudentAccount(
                client(),
                student({ auth_user_id: 's', invited_at: '2026-12-01T00:00:00Z' }),
            ),
        ).resolves.toBe('s');
    });
});
