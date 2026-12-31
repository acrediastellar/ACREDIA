import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Which connected wallet may revoke a credential (docs/decisions/0015). */
const { row, revoke, post } = vi.hoisted(() => ({
    row: { current: {} as Record<string, unknown> },
    revoke: vi.fn(async () => 'tx'),
    post: vi.fn(async () => ({})),
}));

vi.mock('../src/lib/supabase', () => ({
    supabase: {
        from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: row.current, error: null }) }) }) }),
    },
}));
vi.mock('../src/lib/contracts', () => ({
    revokeCredentialOnStellar: revoke,
    issueCredentialOnStellar: vi.fn(),
    generateCredentialHash: vi.fn(),
}));
vi.mock('../src/lib/client/apiClient', () => ({ api: { post } }));
vi.mock('../src/lib/debug', () => ({ debugLog: vi.fn(), captureException: vi.fn(), recordMetric: vi.fn() }));

import { revokeCredentialById } from '../src/lib/credentialService';
import type { StellarSigner } from '../src/lib/stellarSigner';

const signer = (address: string) => ({ address }) as StellarSigner;

beforeEach(() => {
    vi.clearAllMocks();
    row.current = { token_id: '7', revoked: false, issuer_wallet_address: 'G-MAIN', issued_by_wallet_address: 'G-MAYA' };
});

describe('revokeCredentialById', () => {
    it.each(['G-MAIN', 'G-MAYA'])('lets %s revoke, in the institution’s name', async (address) => {
        await revokeCredentialById('c1', signer(address));
        expect(revoke).toHaveBeenCalledWith('7', { address }, 'G-MAIN', undefined);
        expect(post).toHaveBeenCalledWith('/api/institution/credentials/revoke', {
            credentialId: 'c1',
            transactionHash: 'tx',
        });
    });

    it('refuses a colleague before anything is signed, and names both wallets that can', async () => {
        await expect(revokeCredentialById('c1', signer('G-BEN'))).rejects.toThrow(/G-MAYA.*G-MAIN/);
        expect(revoke).not.toHaveBeenCalled();
    });

    it.each([null, 'G-MAIN'])('keeps one wallet for a credential signed by the main wallet (%s)', async (issuedBy) => {
        row.current.issued_by_wallet_address = issuedBy;
        await expect(revokeCredentialById('c1', signer('G-BEN'))).rejects.toThrow(/issued it: G-MAIN$/);
        await revokeCredentialById('c1', signer('G-MAIN'));
        expect(revoke).toHaveBeenCalledOnce();
    });
});
