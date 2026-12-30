import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSupabase, type FakeSupabaseOptions, type Tables } from './helpers/fakeSupabase';

const { getServiceRoleClient, requireAuthenticatedRequest } = vi.hoisted(() => ({
    getServiceRoleClient: vi.fn(),
    requireAuthenticatedRequest: vi.fn(),
}));
vi.mock('../src/lib/serverAuth', () => ({
    getServiceRoleClient,
    requireAuthenticatedRequest,
    isTrustedAdminEmail: () => false,
    hasServiceRoleEnv: () => true,
}));
vi.mock('../src/lib/rateLimit', () => ({ enforceRateLimit: vi.fn(async () => null) }));

import { POST as acceptInvite } from '../src/app/api/auth/accept-invite/route';
import { POST as inviteOne } from '../src/app/api/institution/students/[id]/invite/route';
import { POST as inviteAll } from '../src/app/api/institution/students/invitations/route';
import { POST as addStudents } from '../src/app/api/institution/students/route';

const id = (n: number) => `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`;
const student = (n: number, overrides: Record<string, unknown> = {}) => ({
    id: id(n),
    institution_id: 'uni-a',
    name: `Student ${n}`,
    email: `s${n}@student.test`,
    status: 'invited',
    auth_user_id: null,
    invited_at: null,
    invite_accepted_at: null,
    ...overrides,
});

let tables: Tables;

function use(options: FakeSupabaseOptions = {}) {
    const db = createFakeSupabase(tables, options);
    getServiceRoleClient.mockReturnValue(db.client);
    return db;
}
const post = (body: unknown = {}) =>
    new NextRequest('https://acredia.test/api', { method: 'POST', body: JSON.stringify(body) });
const params = (n: number) => ({ params: Promise.resolve({ id: id(n) }) });

function signIn(role: string) {
    requireAuthenticatedRequest.mockResolvedValue({ ok: true, userId: 'staff', user: {} });
    tables.institution_users = [
        { id: 'm', auth_user_id: 'staff', institution_id: 'uni-a', role, status: 'active', is_active: true },
    ];
}

beforeEach(() => {
    tables = { students: [], profiles: [], admin_audit_logs: [], institutions: [{ id: 'uni-a', name: 'Uni A' }] };
    signIn('owner');
});

describe('inviting one student', () => {
    it('never returns the link', async () => {
        tables.students = [student(1)];
        use();
        const response = await inviteOne(post(), params(1));
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ success: true, outcome: 'emailed', email: 's1@student.test' });
    });

    it("refuses a viewer, another institution's student and a deactivated one", async () => {
        tables.students = [student(1, { institution_id: 'uni-b' }), student(2, { status: 'deactivated' })];
        const db = use();
        expect((await inviteOne(post(), params(1))).status).toBe(404);
        expect((await inviteOne(post(), params(2))).status).toBe(409);
        signIn('viewer');
        expect((await inviteOne(post(), params(2))).status).toBe(403);
        expect((await inviteAll(post())).status).toBe(403);
        expect(db.inviteUserByEmail).not.toHaveBeenCalled();
    });
});

describe('inviting everyone', () => {
    it('works through the list in batches and steps over a student it cannot invite', async () => {
        tables.students = Array.from({ length: 12 }, (_, n) => student(n + 1));
        tables.students.push(student(13, { invited_at: '2026-01-01' }), student(14, { institution_id: 'uni-b' }));
        tables.profiles = [{ id: 'x', email: 's3@student.test', role: 'admin' }];
        use();

        const first = await (await inviteAll(post())).json();
        expect(first).toMatchObject({ invited: 9, next: id(10) });
        expect(first.failed).toEqual([{ email: 's3@student.test', error: expect.stringContaining('another Acredia account') }]);

        const second = await (await inviteAll(post({ after: first.next }))).json();
        expect(second).toMatchObject({ invited: 2, failed: [], next: null });
    });

    it('stops when the email limit is reached, keeping what was sent', async () => {
        tables.students = [student(1), student(2), student(3)];
        let sent = 0;
        use({
            inviteUserByEmail: () =>
                ++sent > 1
                    ? { data: { user: null }, error: { message: 'email rate limit exceeded' } }
                    : { data: { user: { id: 'u1' } }, error: null },
        });
        const body = await (await inviteAll(post())).json();
        expect(body).toMatchObject({ invited: 1, next: null, stopped: expect.stringContaining('Wait an hour') });
        expect(tables.students[1].invited_at).toBeNull();
    });
});

describe('adding students', () => {
    const add = (students: unknown[]) => addStudents(post({ students }));

    it('accepts a person another institution already added', async () => {
        tables.students = [student(1, { institution_id: 'uni-b', email: 'meera@student.test' })];
        use();
        const body = await (await add([{ name: 'Meera', email: 'Meera@Student.test' }])).json();
        expect(body.created).toHaveLength(1);
        expect(body.rejected).toEqual([]);
    });

    it('rejects only the rows that repeat an email or student ID on its own list', async () => {
        tables.students = [student(1, { student_ref: 'R1' })];
        use();
        const body = await (
            await add([
                { name: 'Same email', email: 's1@student.test' },
                { name: 'Same ref', email: 'new@student.test', studentRef: 'R1' },
                { name: 'Fine', email: 'fine@student.test', studentRef: 'R2' },
            ])
        ).json();
        expect(body.summary).toEqual({ requested: 3, created: 1, rejected: 2 });
    });
});

describe('accepting', () => {
    beforeEach(() => {
        requireAuthenticatedRequest.mockResolvedValue({ ok: true, userId: 'u', user: {} });
        tables.institution_users = [];
    });

    it('accepts every waiting invitation, but not a deactivated record', async () => {
        tables.students = [
            student(1, { auth_user_id: 'u' }),
            student(2, { auth_user_id: 'u', institution_id: 'uni-b' }),
            student(3, { auth_user_id: 'u', institution_id: 'uni-c', status: 'deactivated' }),
        ];
        use();
        const response = await acceptInvite(post());
        expect(await response.json()).toMatchObject({ success: true, role: 'student', institution: { name: 'Uni A' } });
        expect(tables.students.map((row) => row.status)).toEqual(['active', 'active', 'deactivated']);
    });

    it('refuses when every institution has deactivated them', async () => {
        tables.students = [student(1, { auth_user_id: 'u', status: 'deactivated' })];
        use();
        expect((await acceptInvite(post())).status).toBe(403);
        expect(tables.students[0].status).toBe('deactivated');
    });
});
