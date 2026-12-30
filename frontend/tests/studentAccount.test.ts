import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSupabase, type FakeSupabaseOptions, type Tables } from './helpers/fakeSupabase';

/**
 * A student's set-up link chooses the account's password, so it goes to the
 * student's inbox only, and never opens an account that somebody else owns.
 */

const { isTrustedAdminEmail } = vi.hoisted(() => ({ isTrustedAdminEmail: vi.fn(() => false) }));
vi.mock('../src/lib/serverAuth', () => ({ isTrustedAdminEmail }));

import { inviteStudent, StudentAccountError, type InvitableStudent } from '../src/lib/studentAccount';

const NOW = new Date('2026-12-30T10:00:00Z');
const REGISTERED = () => ({
    data: { user: null },
    error: { message: 'A user with this email address has already been registered' },
});

const record = (overrides: Record<string, unknown> = {}) => ({
    id: 'row-a',
    institution_id: 'uni-a',
    name: 'Meera',
    email: 'meera@student.test',
    status: 'invited',
    auth_user_id: null,
    invite_accepted_at: null,
    ...overrides,
});

let tables: Tables;

function invite(options: FakeSupabaseOptions = {}, id = 'row-a') {
    const db = createFakeSupabase(tables, options);
    const student = tables.students.find((row) => row.id === id)! as unknown as InvitableStudent & {
        institution_id: string;
    };
    const result = inviteStudent(db.client, {
        student,
        institutionId: student.institution_id,
        actorId: 'staff',
        redirectTo: 'https://acredia.test/auth/accept-invite?next=/dashboard',
        now: NOW,
    });
    return { db, result };
}

beforeEach(() => {
    isTrustedAdminEmail.mockReturnValue(false);
    tables = { profiles: [], students: [record()], admin_audit_logs: [] };
});

describe('inviteStudent', () => {
    it('emails a new student and records the account, the invitation and its expiry', async () => {
        const { db, result } = invite();
        await expect(result).resolves.toBe('emailed');
        expect(db.inviteUserByEmail).toHaveBeenCalledWith('meera@student.test', {
            redirectTo: 'https://acredia.test/auth/accept-invite?next=/dashboard',
            data: { name: 'Meera', role: 'student' },
        });
        const [profile] = tables.profiles;
        expect(profile).toMatchObject({ role: 'student', email: 'meera@student.test' });
        expect(tables.students[0]).toMatchObject({
            auth_user_id: profile.id,
            status: 'invited',
            invited_at: NOW.toISOString(),
            invite_expires_at: '2026-12-31T10:00:00.000Z',
            invite_accepted_at: null,
        });
        expect(tables.admin_audit_logs[0]).toMatchObject({
            action: 'invite_student',
            target_institution_id: 'uni-a',
        });
    });

    it('sends the invitation again to a student who has not set up their account', async () => {
        tables.profiles = [{ id: 'u', email: 'meera@student.test', role: 'student' }];
        tables.students = [record({ auth_user_id: 'u' })];
        const { db, result } = invite({ inviteUserByEmail: REGISTERED });
        await expect(result).resolves.toBe('emailed');
        expect(db.resetPasswordForEmail).toHaveBeenCalledOnce();
        expect(tables.students[0].auth_user_id).toBe('u');
    });

    it('links a second institution to the account the student already uses, without an email', async () => {
        tables.profiles = [{ id: 'u', email: 'meera@student.test', role: 'student' }];
        tables.students = [
            record({ auth_user_id: 'u', status: 'active', invite_accepted_at: '2026-01-01' }),
            record({ id: 'row-b', institution_id: 'uni-b' }),
        ];
        const { db, result } = invite({}, 'row-b');
        await expect(result).resolves.toBe('linked');
        expect(db.inviteUserByEmail).not.toHaveBeenCalled();
        expect(tables.students[1]).toMatchObject({
            auth_user_id: 'u',
            status: 'active',
            invite_accepted_at: NOW.toISOString(),
        });
    });

    it.each(['admin', 'institution'])('refuses the email of an existing %s account', async (role) => {
        tables.profiles = [{ id: 'victim', email: 'meera@student.test', role }];
        const { db, result } = invite();
        await expect(result).rejects.toThrow(/another Acredia account/);
        expect(db.inviteUserByEmail).not.toHaveBeenCalled();
        expect(tables.profiles[0].role).toBe(role);
        expect(tables.students[0].auth_user_id).toBeNull();
    });

    it('refuses an administrator email even before that account exists', async () => {
        isTrustedAdminEmail.mockReturnValue(true);
        const { db, result } = invite();
        await expect(result).rejects.toThrow(StudentAccountError);
        expect(db.inviteUserByEmail).not.toHaveBeenCalled();
    });

    it('refuses an account that no invitation created', async () => {
        const { result } = invite({ inviteUserByEmail: REGISTERED });
        await expect(result).rejects.toThrow(/another Acredia account/);
        expect(tables.profiles).toEqual([]);
        expect(tables.students[0].auth_user_id).toBeNull();
    });

    it('refuses once the student has set up the account, but not after they deleted it', async () => {
        tables.students = [record({ auth_user_id: 'u', invite_accepted_at: '2026-01-01' })];
        await expect(invite().result).rejects.toThrow(/already set up/);

        tables.students = [record({ auth_user_id: null, status: 'active', invite_accepted_at: '2026-01-01' })];
        await expect(invite().result).resolves.toBe('emailed');
        expect(tables.students[0]).toMatchObject({ status: 'invited', invite_accepted_at: null });
    });

    it.each([
        [{ message: 'email rate limit exceeded' }, 429, true],
        [{ message: 'Error sending invite email' }, 502, false],
    ])('reports %o and records nothing', async (error, status, rateLimited) => {
        const { result } = invite({ inviteUserByEmail: () => ({ data: { user: null }, error }) });
        await expect(result).rejects.toMatchObject({ status, rateLimited });
        expect(tables.students[0].auth_user_id).toBeNull();
        expect(tables.students[0].invited_at).toBeUndefined();
    });
});
