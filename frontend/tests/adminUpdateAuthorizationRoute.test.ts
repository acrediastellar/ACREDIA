import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
    mockGetServiceRoleClient,
    mockRequireAdminRequest,
    mockVerifyAdminAuthorizationTransaction,
    mockSingle,
    mockUpdate,
    mockEqAfterUpdate,
    mockAuditInsert,
    mockIsAuthorized,
} = vi.hoisted(() => ({
    mockGetServiceRoleClient: vi.fn(),
    mockRequireAdminRequest: vi.fn(),
    mockVerifyAdminAuthorizationTransaction: vi.fn(),
    mockSingle: vi.fn(),
    mockUpdate: vi.fn(),
    mockEqAfterUpdate: vi.fn(),
    mockAuditInsert: vi.fn(),
    mockIsAuthorized: vi.fn(),
}));

vi.mock('../src/lib/serverAuth', () => ({
    getServiceRoleClient: mockGetServiceRoleClient,
    requireAdminRequest: mockRequireAdminRequest,
}));

vi.mock('../src/lib/adminAuthorizationVerification', () => ({
    verifyAdminAuthorizationTransaction: mockVerifyAdminAuthorizationTransaction,
    isValidIssuerWallet: (value: unknown) => typeof value === 'string' && value.startsWith('G'),
}));

vi.mock('../src/lib/contractReads', () => ({ isAuthorizedIssuerOnChain: mockIsAuthorized }));

import { POST } from '../src/app/api/admin/update-authorization/route';

function request(body: unknown): NextRequest {
    return new NextRequest('http://localhost:3000/api/admin/update-authorization', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
}

describe('admin update authorization route', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockRequireAdminRequest.mockResolvedValue({ ok: true, userId: 'admin-1' });
        mockEqAfterUpdate.mockResolvedValue({ error: null });
        mockAuditInsert.mockResolvedValue({ error: null });
        mockUpdate.mockReturnValue({ eq: mockEqAfterUpdate });
        mockSingle.mockResolvedValue({
            data: { id: 'institution-1', wallet_address: 'GWALLET' },
            error: null,
        });
        mockGetServiceRoleClient.mockReturnValue({
            from: vi.fn((table: string) => {
                // The owner to notify is resolved through the membership table
                // since Issue #238, whose query chains further than the
                // institution lookup does.
                if (table === 'institution_users') {
                    const builder: Record<string, unknown> = {};
                    for (const method of ['select', 'eq', 'in', 'order', 'limit']) {
                        builder[method] = () => builder;
                    }
                    builder.maybeSingle = async () => ({
                        data: { auth_user_id: 'owner-user', role: 'owner' },
                        error: null,
                    });
                    return builder;
                }

                if (table === 'admin_audit_logs') return { insert: mockAuditInsert };

                if (table === 'jobs') {
                    return { insert: vi.fn(async () => ({ error: null })) };
                }

                return {
                    select: vi.fn(() => ({
                        eq: vi.fn(() => ({
                            single: mockSingle,
                        })),
                    })),
                    update: mockUpdate,
                };
            }),
        });
    });

    it('marks an institution verified only after transaction verification succeeds', async () => {
        mockVerifyAdminAuthorizationTransaction.mockResolvedValue({
            ok: true,
            walletAddress: 'GVERIFIEDWALLET',
            transactionHash: 'a'.repeat(64),
            contractId: 'CCONTRACT',
        });

        const response = await POST(
            request({
                walletAddress: 'GVERIFIEDWALLET',
                transactionHash: 'A'.repeat(64),
            }),
        );
        const payload = await response.json();

        expect(response.status).toBe(200);
        expect(payload.success).toBe(true);
        expect(mockUpdate).toHaveBeenCalledWith({
            verified: true,
            status: 'verified',
            authorization_tx_hash: 'a'.repeat(64),
        });
        expect(mockEqAfterUpdate).toHaveBeenCalledWith('id', 'institution-1');
        expect(mockAuditInsert).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'authorize_institution',
                actor_admin_id: 'admin-1',
                target_institution_id: 'institution-1',
            }),
        );
    });

    it('returns verifier failure states without updating the database', async () => {
        mockVerifyAdminAuthorizationTransaction.mockResolvedValue({
            ok: false,
            code: 'wrong-wallet',
            message: 'Authorization transaction succeeded, but it authorized a different wallet.',
            status: 422,
        });

        const response = await POST(
            request({
                walletAddress: 'GVERIFIEDWALLET',
                transactionHash: 'a'.repeat(64),
            }),
        );
        const payload = await response.json();

        expect(response.status).toBe(422);
        expect(payload).toEqual({
            success: false,
            error: 'Authorization transaction succeeded, but it authorized a different wallet.',
            code: 'wrong-wallet',
        });
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('brings the record up to date for a wallet the contract already authorizes', async () => {
        mockIsAuthorized.mockResolvedValue(true);

        const response = await POST(request({ walletAddress: 'GVERIFIEDWALLET' }));

        expect(response.status).toBe(200);
        // No transaction happened, so none is recorded over an earlier one.
        expect(mockUpdate).toHaveBeenCalledWith({ verified: true, status: 'verified' });
    });

    it.each([
        ['the contract does not authorize the wallet', async () => false, 422],
        ['the network cannot be asked', async () => { throw new Error('down'); }, 503],
    ])('without a transaction, changes nothing when %s', async (_name, answer, status) => {
        mockIsAuthorized.mockImplementation(answer);

        const response = await POST(request({ walletAddress: 'GVERIFIEDWALLET' }));

        expect(response.status).toBe(status);
        expect(mockUpdate).not.toHaveBeenCalled();
    });
});
