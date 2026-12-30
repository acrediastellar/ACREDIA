import { NextRequest } from 'next/server';
import { Keypair } from '@stellar/stellar-sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSupabase, type Tables } from './helpers/fakeSupabase';

const { mockAuth, mockClient } = vi.hoisted(() => ({ mockAuth: vi.fn(), mockClient: vi.fn() }));

vi.mock('../src/lib/serverAuth', () => ({
    requireAuthenticatedRequest: mockAuth,
    getServiceRoleClient: mockClient,
}));
vi.mock('../src/lib/rateLimit', () => ({
    enforceRateLimit: vi.fn(async () => null),
    getClientIp: () => '203.0.113.1',
}));

import { POST as challenge } from '../src/app/api/student/wallet/challenge/route';
import { POST as link } from '../src/app/api/student/wallet/route';

const wallet = Keypair.random();
const address = wallet.publicKey();

function request(body: unknown) {
    return new NextRequest('https://acredia.test/api/student/wallet', {
        method: 'POST',
        body: JSON.stringify(body),
    });
}

const sign = (message: string, signer = wallet) =>
    Buffer.from(signer.sign(Buffer.from(message, 'utf8'))).toString('base64');

describe('linking a student wallet', () => {
    let tables: Tables;

    beforeEach(() => {
        tables = {
            students: [{ id: 'stu-1', auth_user_id: 'account-1', institution_id: 'inst-1' }],
            wallet_claim_nonces: [],
            student_wallets: [],
        };
        mockClient.mockReturnValue(createFakeSupabase(tables).client);
        mockAuth.mockResolvedValue({ ok: true, userId: 'account-1', user: { email: 'ada@student.test' } });
    });

    const start = async () => (await challenge(request({ walletAddress: address }))).json();

    it('links the wallet that signed the challenge, once', async () => {
        const { nonce, message } = await start();
        expect(message).toContain('Account: ada@student.test');
        expect(message).toContain(`Wallet: ${address}`);

        const proof = { walletAddress: address, nonce, signature: sign(message) };
        expect((await link(request(proof))).status).toBe(200);
        expect(tables.student_wallets).toHaveLength(1);
        expect(tables.student_wallets[0]).toMatchObject({ auth_user_id: 'account-1', wallet_address: address });

        expect((await link(request(proof))).status).toBe(409);
    });

    it('refuses a signature from another wallet', async () => {
        const { nonce, message } = await start();
        const signature = sign(message, Keypair.random());
        expect((await link(request({ walletAddress: address, nonce, signature }))).status).toBe(422);
        expect(tables.student_wallets).toHaveLength(0);
    });

    it('refuses a message signed for a different account', async () => {
        const { nonce, message } = await start();
        mockAuth.mockResolvedValue({ ok: true, userId: 'account-1', user: { email: 'mallory@student.test' } });
        const response = await link(request({ walletAddress: address, nonce, signature: sign(message) }));
        expect(response.status).toBe(422);
    });

    it('refuses an expired challenge', async () => {
        const { nonce, message } = await start();
        tables.wallet_claim_nonces[0].expires_at = '2020-01-01T00:00:00.000Z';
        const response = await link(request({ walletAddress: address, nonce, signature: sign(message) }));
        expect(response.status).toBe(409);
        expect(tables.student_wallets).toHaveLength(0);
    });

    it('refuses someone who is not a student', async () => {
        tables.students = [];
        expect((await challenge(request({ walletAddress: address }))).status).toBe(403);
        expect(tables.wallet_claim_nonces).toHaveLength(0);
    });
});
