import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSupabase, type Tables } from './helpers/fakeSupabase';

/** Resetting a colleague's two-step login when their phone is lost. */

const mocks = vi.hoisted(() => ({
    requireAuthenticatedRequest: vi.fn(),
    requireAdminRequest: vi.fn(),
    getServiceRoleClient: vi.fn(),
    listFactors: vi.fn(),
    deleteFactor: vi.fn(),
}));
vi.mock('../src/lib/serverAuth', () => mocks);
vi.mock('../src/lib/rateLimit', () => ({ enforceRateLimit: vi.fn(async () => null) }));

import { POST as OWNER_RESET } from '../src/app/api/institution/members/[memberId]/reset-two-step/route';
import { POST as ADMIN_RESET } from '../src/app/api/admin/institutions/[id]/members/[memberId]/reset-two-step/route';

const INST = 'aaaaaaaa-0000-4000-8000-000000000001';
const OTHER = 'bbbbbbbb-0000-4000-8000-000000000002';
const OWNER_ROW = 'aaaaaaaa-0000-4000-8000-000000000011';
const ISSUER_ROW = 'aaaaaaaa-0000-4000-8000-000000000012';
const OTHER_ROW = 'bbbbbbbb-0000-4000-8000-000000000021';

let tables: Tables;

const post = (body: unknown = {}) =>
    new NextRequest('https://acredia.test/api/x', { method: 'POST', body: JSON.stringify(body) });
const asOwner = (memberId: string) => OWNER_RESET(post(), { params: Promise.resolve({ memberId }) });
const asAdmin = (memberId: string, body: unknown = { verificationMethod: 'Called the registrar back' }, id = INST) =>
    ADMIN_RESET(post(body), { params: Promise.resolve({ id, memberId }) });
const signIn = (userId: string) =>
    mocks.requireAuthenticatedRequest.mockResolvedValue({ ok: true, userId, user: { id: userId } });

beforeEach(() => {
    vi.clearAllMocks();
    tables = {
        institution_users: [
            { id: OWNER_ROW, institution_id: INST, auth_user_id: 'owner', role: 'owner', status: 'active' },
            { id: ISSUER_ROW, institution_id: INST, auth_user_id: 'issuer', role: 'issuer', status: 'active' },
            { id: OTHER_ROW, institution_id: OTHER, auth_user_id: 'outsider', role: 'owner', status: 'active' },
        ],
        profiles: [{ id: 'issuer', email: 'issuer@uni.test' }, { id: 'owner', email: 'owner@uni.test' }],
        admin_audit_logs: [],
    };
    const { client } = createFakeSupabase(tables);
    Object.assign((client as unknown as { auth: { admin: object } }).auth.admin, {
        mfa: { listFactors: mocks.listFactors, deleteFactor: mocks.deleteFactor },
    });
    mocks.getServiceRoleClient.mockReturnValue(client);
    mocks.listFactors.mockResolvedValue({ data: { factors: [{ id: 'f1' }, { id: 'f2' }] }, error: null });
    mocks.deleteFactor.mockResolvedValue({ data: {}, error: null });
    mocks.requireAdminRequest.mockResolvedValue({ ok: true, userId: 'admin' });
});

describe('an owner resets a colleague', () => {
    it('removes every authenticator and records who did it', async () => {
        signIn('owner');
        expect((await asOwner(ISSUER_ROW)).status).toBe(200);
        expect(mocks.deleteFactor.mock.calls.map(([args]) => args)).toEqual([
            { userId: 'issuer', id: 'f1' },
            { userId: 'issuer', id: 'f2' },
        ]);
        expect(tables.admin_audit_logs).toEqual([
            expect.objectContaining({
                action: 'reset_two_step',
                target_institution_id: INST,
                new_poc_id: 'issuer',
                new_poc_email: 'issuer@uni.test',
                details: expect.objectContaining({ actorUserId: 'owner' }),
            }),
        ]);
    });

    it.each([
        ['an issuer trying it', 'issuer', OWNER_ROW, 403],
        ['a member of another institution', 'owner', OTHER_ROW, 404],
        ['their own account', 'owner', OWNER_ROW, 400],
    ])('refuses %s', async (_name, caller, target, status) => {
        signIn(caller);
        expect((await asOwner(target)).status).toBe(status);
        expect(mocks.deleteFactor).not.toHaveBeenCalled();
    });

    it('says so when there is nothing to reset', async () => {
        signIn('owner');
        mocks.listFactors.mockResolvedValue({ data: { factors: [] }, error: null });
        expect((await asOwner(ISSUER_ROW)).status).toBe(409);
        expect(tables.admin_audit_logs).toEqual([]);
    });

    it('reports a failed removal instead of claiming success', async () => {
        signIn('owner');
        mocks.deleteFactor.mockResolvedValue({ data: null, error: new Error('no') });
        expect((await asOwner(ISSUER_ROW)).status).toBe(500);
    });
});

describe('an administrator resets a member', () => {
    it('records how the person was checked', async () => {
        expect((await asAdmin(OWNER_ROW)).status).toBe(200);
        expect(tables.admin_audit_logs).toEqual([
            expect.objectContaining({
                action: 'reset_two_step',
                actor_admin_id: 'admin',
                new_poc_email: 'owner@uni.test',
                details: expect.objectContaining({ verificationMethod: 'Called the registrar back' }),
            }),
        ]);
    });

    it('needs to know how the person was checked', async () => {
        expect((await asAdmin(OWNER_ROW, {})).status).toBe(400);
        expect(mocks.deleteFactor).not.toHaveBeenCalled();
    });

    it('refuses a member of a different institution', async () => {
        expect((await asAdmin(OTHER_ROW)).status).toBe(404);
    });

    it('refuses anyone who is not an administrator', async () => {
        mocks.requireAdminRequest.mockResolvedValue({ ok: false, status: 403, error: 'Admin access required' });
        expect((await asAdmin(OWNER_ROW)).status).toBe(403);
        expect(mocks.deleteFactor).not.toHaveBeenCalled();
    });
});
