import { NextRequest } from 'next/server';
import { Keypair } from '@stellar/stellar-sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
    mockCreateUserScopedServerClient,
    mockGetServiceRoleClient,
    mockHasServiceRoleEnv,
    mockRequireAuthenticatedRequest,
    mockEqAfterFind,
    mockMaybeSingle,
    mockUpdate,
    mockFirstEqAfterUpdate,
    mockSelectAfterUpdate,
    mockSingleAfterUpdate,
} = vi.hoisted(() => ({
    mockCreateUserScopedServerClient: vi.fn(),
    mockGetServiceRoleClient: vi.fn(),
    mockHasServiceRoleEnv: vi.fn(),
    mockRequireAuthenticatedRequest: vi.fn(),
    mockEqAfterFind: vi.fn(),
    mockMaybeSingle: vi.fn(),
    mockUpdate: vi.fn(),
    mockFirstEqAfterUpdate: vi.fn(),
    mockSelectAfterUpdate: vi.fn(),
    mockSingleAfterUpdate: vi.fn(),
}));

vi.mock('../src/lib/serverAuth', () => ({
    createUserScopedServerClient: mockCreateUserScopedServerClient,
    getServiceRoleClient: mockGetServiceRoleClient,
    hasServiceRoleEnv: mockHasServiceRoleEnv,
    requireAuthenticatedRequest: mockRequireAuthenticatedRequest,
}));

import { POST } from '../src/app/api/institution/link-wallet/route';
import { buildInstitutionWalletMessage } from '../src/lib/walletOwnership';

const NONCE = 'n'.repeat(64);

function request(body: unknown): NextRequest {
    return new NextRequest('http://localhost:3000/api/institution/link-wallet', {
        method: 'POST',
        headers: {
            Authorization: 'Bearer valid-token',
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
    });
}

describe('institution link wallet route', () => {
    const wallet = Keypair.random();
    const walletAddress = wallet.publicKey();
    const sign = (message: string, signer = wallet) =>
        Buffer.from(signer.sign(Buffer.from(message, 'utf8'))).toString('base64');
    const proof = {
        nonce: NONCE,
        signature: sign(buildInstitutionWalletMessage(walletAddress, NONCE)),
    };
    /** The unspent challenge rows, as the database would match them. */
    let nonceRow: { id: string } | null;

    let membershipRow: Record<string, unknown> | null;

    beforeEach(() => {
        vi.clearAllMocks();
        nonceRow = { id: 'nonce-1' };
        membershipRow = {
            institution_id: 'institution-1',
            role: 'owner',
            status: 'active',
        };
        mockRequireAuthenticatedRequest.mockResolvedValue({ ok: true, userId: 'institution-user' });
        mockHasServiceRoleEnv.mockReturnValue(true);
        mockEqAfterFind.mockReturnValue({ maybeSingle: mockMaybeSingle });
        mockMaybeSingle.mockResolvedValue({
            data: { id: 'institution-1', wallet_address: null },
            error: null,
        });
        // The update is now scoped by institution id alone — membership, not a
        // repeated auth_user_id filter, is what proves ownership.
        mockUpdate.mockReturnValue({ eq: mockFirstEqAfterUpdate });
        mockFirstEqAfterUpdate.mockReturnValue({ select: mockSelectAfterUpdate });
        mockSelectAfterUpdate.mockReturnValue({ single: mockSingleAfterUpdate });
        mockSingleAfterUpdate.mockResolvedValue({
            data: { id: 'institution-1', wallet_address: walletAddress },
            error: null,
        });

        mockGetServiceRoleClient.mockReturnValue({
            from: vi.fn((table: string) => {
                if (table === 'institution_users') {
                    const builder: Record<string, unknown> = {};
                    for (const method of ['select', 'eq', 'in', 'order', 'limit']) {
                        builder[method] = () => builder;
                    }
                    builder.maybeSingle = async () => ({
                        data: membershipRow,
                        error: null,
                    });
                    return builder;
                }

                if (table === 'wallet_claim_nonces') {
                    const builder: Record<string, unknown> = {};
                    for (const method of ['update', 'eq', 'is', 'gt', 'select']) {
                        builder[method] = () => builder;
                    }
                    builder.maybeSingle = async () => ({ data: nonceRow, error: null });
                    return builder;
                }

                return {
                    select: vi.fn(() => ({
                        eq: mockEqAfterFind,
                    })),
                    update: mockUpdate,
                };
            }),
        });
    });

    it('links the authenticated institution wallet and clears stale authorization', async () => {
        const response = await POST(request({ walletAddress, ...proof }));
        const payload = await response.json();

        expect(response.status).toBe(200);
        expect(payload).toEqual({
            success: true,
            walletAddress,
            changed: true,
        });
        expect(mockEqAfterFind).toHaveBeenCalledWith('id', 'institution-1');
        expect(mockUpdate).toHaveBeenCalledWith({
            wallet_address: walletAddress,
            verified: false,
            status: 'pending',
            authorization_tx_hash: null,
        });
        expect(mockFirstEqAfterUpdate).toHaveBeenCalledWith('id', 'institution-1');
    });

    it.each([
        ['no signature', {}, 400],
        ['a signature from another wallet', { nonce: NONCE, signature: sign(buildInstitutionWalletMessage(walletAddress, NONCE), Keypair.random()) }, 422],
        ['a signature for something else', { nonce: NONCE, signature: sign(`Wallet: ${walletAddress}\nChallenge: ${NONCE}`) }, 422],
    ])('refuses to link a wallet on %s', async (_case, body, status) => {
        const response = await POST(request({ walletAddress, ...body }));
        expect(response.status).toBe(status);
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('refuses a challenge that was used, expired or never issued', async () => {
        nonceRow = null;
        const response = await POST(request({ walletAddress, ...proof }));
        expect(response.status).toBe(409);
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('does not reset authorization when the same wallet is already linked', async () => {
        mockMaybeSingle.mockResolvedValue({
            data: { id: 'institution-1', wallet_address: walletAddress },
            error: null,
        });

        const response = await POST(request({ walletAddress }));
        const payload = await response.json();

        expect(response.status).toBe(200);
        expect(payload).toEqual({
            success: true,
            walletAddress,
            changed: false,
        });
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('never replaces a linked wallet unless the change is confirmed', async () => {
        mockMaybeSingle.mockResolvedValue({
            data: { id: 'institution-1', wallet_address: Keypair.random().publicKey() },
            error: null,
        });

        const refused = await POST(request({ walletAddress }));
        expect(refused.status).toBe(409);
        expect((await refused.json()).code).toBe('wallet_already_linked');
        expect(mockUpdate).not.toHaveBeenCalled();

        const confirmed = await POST(request({ walletAddress, ...proof, replace: true }));
        expect(confirmed.status).toBe(200);
        expect(mockUpdate).toHaveBeenCalledTimes(1);
    });

    it('rejects invalid Stellar wallet addresses', async () => {
        const response = await POST(request({ walletAddress: 'not-a-stellar-key' }));
        const payload = await response.json();

        expect(response.status).toBe(400);
        expect(payload).toEqual({
            success: false,
            error: 'Wallet address must be a valid Stellar public key',
        });
        expect(mockGetServiceRoleClient).not.toHaveBeenCalled();
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('requires an institution profile for the authenticated user', async () => {
        mockMaybeSingle.mockResolvedValue({ data: null, error: null });

        const response = await POST(request({ walletAddress }));
        const payload = await response.json();

        expect(response.status).toBe(404);
        expect(payload).toEqual({
            success: false,
            error: 'Institution profile not found',
        });
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('requires a membership, not merely the deprecated owner column', async () => {
        membershipRow = null;
        mockMaybeSingle.mockResolvedValue({ data: null, error: null });

        const response = await POST(request({ walletAddress }));

        expect(response.status).toBe(404);
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('refuses a read-only member, enforcing the role server-side', async () => {
        membershipRow = {
            institution_id: 'institution-1',
            role: 'viewer',
            status: 'active',
        };

        const response = await POST(request({ walletAddress }));
        const payload = await response.json();

        expect(response.status).toBe(403);
        expect(payload).toEqual({
            success: false,
            error: 'Your role does not permit changing the wallet',
        });
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('keeps a suspended institution suspended when it links a new wallet', async () => {
        mockMaybeSingle.mockResolvedValue({
            data: { id: 'institution-1', wallet_address: null, status: 'suspended' },
            error: null,
        });

        const response = await POST(request({ walletAddress, ...proof }));

        expect(response.status).toBe(200);
        expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: 'suspended', verified: false }));
    });
});
