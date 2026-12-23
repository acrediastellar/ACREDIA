import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSupabase, fakeId, type Tables } from './helpers/fakeSupabase';

/** Suspend, platform revoke and pause: recorded only when the contract confirms them. */

const CONTRACT = 'CCONTRACT';
const WALLET = 'GWALLET';
const HASH = 'a'.repeat(64);

const mocks = vi.hoisted(() => ({
    requireAdmin: vi.fn(),
    client: vi.fn(),
    getTransaction: vi.fn(),
    isAuthorized: vi.fn(),
    controls: vi.fn(),
}));

vi.mock('../src/lib/serverAuth', () => ({
    requireAdminRequest: mocks.requireAdmin,
    getServiceRoleClient: mocks.client,
}));
vi.mock('../src/lib/rateLimit', () => ({ enforceRateLimit: vi.fn(async () => null) }));
vi.mock('../src/lib/sorobanServer', () => ({ sorobanServer: { getTransaction: mocks.getTransaction } }));
vi.mock('../src/lib/stellar', async (original) => ({
    ...(await original<typeof import('../src/lib/stellar')>()),
    getContractAddress: () => CONTRACT,
}));
vi.mock('../src/lib/contractReads', () => ({
    isAuthorizedIssuerOnChain: mocks.isAuthorized,
    getContractControlsFromChain: mocks.controls,
}));

import { POST as suspend } from '../src/app/api/admin/institutions/[id]/suspend/route';
import { POST as revoke } from '../src/app/api/admin/credentials/[id]/revoke/route';
import { GET as readContract, POST as recordPause } from '../src/app/api/admin/contract-state/route';

const institutionId = fakeId();
const credentialId = fakeId();
let tables: Tables;

const post = (body: unknown) =>
    new NextRequest('https://acredia.test/api', { method: 'POST', body: JSON.stringify(body) });
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const confirms = (...topics: string[]) =>
    mocks.getTransaction.mockResolvedValue({
        status: 'SUCCESS',
        createdAt: 1_800_000_000,
        events: { contractEventsXdr: [[{ contractId: CONTRACT, topics }]] },
    });

beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAdmin.mockResolvedValue({ ok: true, userId: 'admin-1' });
    tables = {
        institutions: [{ id: institutionId, wallet_address: WALLET, status: 'verified', verified: true }],
        credentials: [{ id: credentialId, token_id: '7', institution_id: institutionId, revoked: false }],
        admin_audit_logs: [],
    };
    mocks.client.mockReturnValue(createFakeSupabase(tables).client);
});

describe('suspending an institution', () => {
    const body = { reason: 'Lost accreditation', transactionHash: HASH };

    it('records it with the reason once the contract has withdrawn the right', async () => {
        confirms('issuer_revoked', WALLET);
        mocks.isAuthorized.mockResolvedValue(false);

        const response = await suspend(post(body), params(institutionId));

        expect(response.status).toBe(200);
        expect(tables.institutions[0]).toMatchObject({ status: 'suspended', verified: false });
        expect(tables.admin_audit_logs[0]).toMatchObject({
            action: 'suspend_institution',
            actor_admin_id: 'admin-1',
            details: { reason: 'Lost accreditation', transactionHash: HASH },
        });
    });

    it.each([
        ['the wallet can still issue', () => mocks.isAuthorized.mockResolvedValue(true), 409],
        ['the network cannot be asked', () => mocks.isAuthorized.mockRejectedValue(new Error('down')), 503],
        ['the transaction withdrew someone else', () => confirms('issuer_revoked', 'GOTHER'), 422],
    ])('changes nothing when %s', async (_name, arrange, status) => {
        confirms('issuer_revoked', WALLET);
        mocks.isAuthorized.mockResolvedValue(false);
        arrange();

        const response = await suspend(post(body), params(institutionId));

        expect(response.status).toBe(status);
        expect(tables.institutions[0].status).toBe('verified');
        expect(tables.admin_audit_logs).toHaveLength(0);
    });

    it('needs a reason, and an administrator', async () => {
        expect((await suspend(post({ reason: ' ' }), params(institutionId))).status).toBe(400);
        mocks.requireAdmin.mockResolvedValue({ ok: false, status: 403, error: 'Admin access required' });
        expect((await suspend(post(body), params(institutionId))).status).toBe(403);
        expect(tables.institutions[0].status).toBe('verified');
    });
});

describe('revoking a credential as the platform', () => {
    const body = { reason: 'Issued by mistake', transactionHash: HASH };

    it('marks it as a platform revocation, dated by the ledger', async () => {
        confirms('credential_revoked_by_owner', '7');

        expect((await revoke(post(body), params(credentialId))).status).toBe(200);
        expect(tables.credentials[0]).toMatchObject({
            revoked: true,
            revocation_source: 'platform',
            revoked_at: new Date(1_800_000_000_000).toISOString(),
        });
        expect(tables.admin_audit_logs[0]).toMatchObject({
            action: 'revoke_credential',
            target_institution_id: institutionId,
        });
    });

    it.each([
        ['another token', ['credential_revoked_by_owner', '8']],
        ['an issuer revocation', ['credential_revoked', '7']],
    ])('rejects a transaction for %s', async (_name, topics) => {
        confirms(...topics);
        expect((await revoke(post(body), params(credentialId))).status).toBe(422);
        expect(tables.credentials[0].revoked).toBe(false);
    });
});

describe('contract controls', () => {
    it('records a pause only from a transaction that paused', async () => {
        confirms('unpaused');
        const body = { action: 'pause', reason: 'Suspected stolen key', transactionHash: HASH };
        expect((await recordPause(post(body))).status).toBe(422);

        confirms('paused');
        expect((await recordPause(post(body))).status).toBe(200);
        expect(tables.admin_audit_logs.map((row) => row.action)).toEqual(['pause_contract']);
    });

    it('records the emergency key the contract holds, not the one the browser names', async () => {
        confirms('guardian_changed');
        mocks.controls.mockResolvedValue({ guardian: 'GREAL' });
        const body = {
            action: 'set_guardian',
            guardian: 'GCLAIMED',
            reason: 'New on-call person',
            transactionHash: HASH,
        };
        expect((await recordPause(post(body))).status).toBe(200);
        expect(tables.admin_audit_logs[0]).toMatchObject({
            action: 'set_guardian',
            details: { guardian: 'GREAL' },
        });
    });

    it('records a cancelled transfer only from its own event', async () => {
        const body = {
            action: 'cancel_owner_transfer',
            reason: 'Wrong address proposed',
            transactionHash: HASH,
        };
        confirms('owner_transfer_proposed');
        expect((await recordPause(post(body))).status).toBe(422);
        confirms('owner_transfer_cancelled');
        expect((await recordPause(post(body))).status).toBe(200);
        expect(tables.admin_audit_logs.map((row) => row.action)).toEqual(['cancel_owner_transfer']);
    });

    it('reports an unreachable network instead of guessing "running"', async () => {
        mocks.controls.mockRejectedValue(new Error('down'));
        const response = await readContract(new NextRequest('https://acredia.test/api'));
        expect(response.status).toBe(503);
    });
});
