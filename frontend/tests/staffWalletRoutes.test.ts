import { NextRequest } from 'next/server';
import { Keypair } from '@stellar/stellar-sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSupabase, type Tables } from './helpers/fakeSupabase';

/**
 * Linking a person to their own wallet (docs/decisions/0015). These routes
 * name wallets; the contract alone decides which may issue.
 */
const { mockAuth, mockClient, mockOnChain } = vi.hoisted(() => ({
    mockAuth: vi.fn(),
    mockClient: vi.fn(),
    mockOnChain: vi.fn(),
}));

vi.mock('../src/lib/serverAuth', () => ({
    requireAuthenticatedRequest: mockAuth,
    getServiceRoleClient: mockClient,
}));
vi.mock('../src/lib/rateLimit', () => ({
    enforceRateLimit: vi.fn(async () => null),
    getClientIp: () => '203.0.113.1',
}));
vi.mock('../src/lib/contracts', async (original) => ({
    ...(await original<typeof import('../src/lib/contracts')>()),
    getStaffWallets: mockOnChain,
}));

import { POST as challenge } from '../src/app/api/institution/staff-wallets/challenge/route';
import { DELETE, GET, POST } from '../src/app/api/institution/staff-wallets/route';
import { mergeStaffWallets } from '../src/hooks/useStaffWallets';
import type { StaffWalletView } from '../src/lib/staffWallets';

const INST = 'inst-1';
const main = Keypair.random().publicKey();
const maya = Keypair.random();
const address = maya.publicKey();

let tables: Tables;

const signIn = (userId: string) =>
    mockAuth.mockResolvedValue({ ok: true, userId, user: { email: `${userId}@uni.test` } });

const request = (method: string, body?: unknown) =>
    new NextRequest('https://acredia.test/api/institution/staff-wallets', {
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
    });

const sign = (message: string, signer = maya) =>
    Buffer.from(signer.sign(Buffer.from(message, 'utf8'))).toString('base64');

async function link(walletAddress = address, signer = maya) {
    const started = await challenge(request('POST', { walletAddress }));
    if (started.status !== 200) return started;
    const { nonce, message } = await started.json();
    return POST(request('POST', { walletAddress, nonce, signature: sign(message, signer) }));
}

beforeEach(() => {
    tables = {
        institutions: [{ id: INST, wallet_address: main }],
        institution_users: [
            { id: 'm-owner', institution_id: INST, auth_user_id: 'olive', role: 'owner', status: 'active' },
            { id: 'm-maya', institution_id: INST, auth_user_id: 'maya', role: 'issuer', status: 'active' },
            { id: 'm-ben', institution_id: INST, auth_user_id: 'ben', role: 'issuer', status: 'active' },
            { id: 'm-vic', institution_id: INST, auth_user_id: 'vic', role: 'viewer', status: 'active' },
        ],
        profiles: [{ id: 'maya', full_name: 'Maya Rao', email: 'maya@uni.test' }],
        wallet_claim_nonces: [],
        institution_staff_wallets: [],
        credentials: [],
    };
    mockClient.mockReturnValue(
        createFakeSupabase(tables, { unique: { institution_staff_wallets: ['institution_id', 'wallet_address'] } })
            .client,
    );
    mockOnChain.mockResolvedValue([]);
    signIn('maya');
});

describe('linking a staff wallet', () => {
    it('links the wallet to the person who signed, and says it becomes public', async () => {
        const { message } = await (await challenge(request('POST', { walletAddress: address }))).json();
        expect(message).toContain('Account: maya@uni.test');
        expect(message).toContain(`Wallet: ${address}`);
        expect(message).toContain('permanently');

        expect((await link()).status).toBe(200);
        expect(tables.institution_staff_wallets).toMatchObject([
            { institution_id: INST, wallet_address: address, auth_user_id: 'maya' },
        ]);
        // Linking the same one again changes nothing.
        expect((await link()).status).toBe(200);
        expect(tables.institution_staff_wallets).toHaveLength(1);
    });

    it('refuses a signature by another wallet, and a used challenge', async () => {
        expect((await link(address, Keypair.random())).status).toBe(422);

        const { nonce, message } = await (await challenge(request('POST', { walletAddress: address }))).json();
        const proof = { walletAddress: address, nonce, signature: sign(message) };
        expect((await POST(request('POST', proof))).status).toBe(200);
        expect((await POST(request('POST', proof))).status).toBe(409);
    });

    it('refuses a message signed for a colleague’s account', async () => {
        const { nonce, message } = await (await challenge(request('POST', { walletAddress: address }))).json();
        signIn('ben');
        const response = await POST(request('POST', { walletAddress: address, nonce, signature: sign(message) }));
        expect(response.status).toBe(422);
    });

    it('gives a wallet to one person only', async () => {
        await link();
        signIn('ben');
        const response = await link();
        expect(response.status).toBe(409);
        expect((await response.json()).error).toMatch(/someone else on your team/);
        expect(tables.institution_staff_wallets).toMatchObject([{ auth_user_id: 'maya' }]);
    });

    it('refuses the main wallet, a viewer, a stranger, and an institution without a main wallet', async () => {
        const mainWallet = Keypair.random();
        tables.institutions[0].wallet_address = mainWallet.publicKey();
        expect((await link(mainWallet.publicKey(), mainWallet)).status).toBe(409);

        tables.institutions[0].wallet_address = null;
        expect((await link()).status).toBe(409);
        tables.institutions[0].wallet_address = main;

        signIn('vic');
        expect((await link()).status).toBe(403);
        expect((await POST(request('POST', { walletAddress: address, nonce: 'n', signature: 's' }))).status).toBe(403);
        signIn('stranger');
        expect((await link()).status).toBe(403);
        expect((await GET(request('GET'))).status).toBe(403);
        expect(tables.institution_staff_wallets).toHaveLength(0);
    });
});

describe('listing staff wallets', () => {
    const list = async () => (await (await GET(request('GET'))).json()).wallets as StaffWalletView[];

    it('names the person, and says when they may no longer issue', async () => {
        await link();
        expect(await list()).toEqual([
            { address, memberId: 'm-maya', name: 'Maya Rao', email: 'maya@uni.test', isYou: true, mayIssue: true },
        ]);

        tables.institution_users[1].role = 'viewer';
        signIn('olive');
        expect(await list()).toMatchObject([{ isYou: false, memberId: 'm-maya', mayIssue: false }]);

        tables.institution_users[1].status = 'deactivated';
        expect(await list()).toMatchObject([{ name: 'Maya Rao', memberId: null, mayIssue: false }]);
    });

    it('never shows another institution’s', async () => {
        await link();
        tables.institution_users.push({
            id: 'm-x', institution_id: 'inst-2', auth_user_id: 'xena', role: 'owner', status: 'active',
        });
        signIn('xena');
        expect(await list()).toEqual([]);
    });
});

describe('unlinking a staff wallet', () => {
    const unlink = () => DELETE(request('DELETE', { walletAddress: address }));

    beforeEach(async () => {
        await link();
    });

    it('is for the person themselves or an owner', async () => {
        signIn('ben');
        expect((await unlink()).status).toBe(403);
        signIn('olive');
        expect((await unlink()).status).toBe(200);
        expect((await unlink()).status).toBe(404);
    });

    it('is refused while the wallet can issue, and once it has issued', async () => {
        mockOnChain.mockResolvedValue([address]);
        expect((await unlink()).status).toBe(409);

        mockOnChain.mockResolvedValue([]);
        tables.credentials.push({ id: 'c1', institution_id: INST, issued_by_wallet_address: address });
        expect((await unlink()).status).toBe(409);

        tables.credentials.length = 0;
        mockOnChain.mockRejectedValue(new Error('network'));
        expect((await unlink()).status).toBe(500);
        expect(tables.institution_staff_wallets).toHaveLength(1);
        mockOnChain.mockResolvedValue('unsupported');
        expect((await unlink()).status).toBe(200);
    });
});

describe('mergeStaffWallets', () => {
    const person = (over: Partial<StaffWalletView>): StaffWalletView => ({
        address, memberId: 'm', name: 'Maya', email: null, isYou: false, mayIssue: true, ...over,
    });

    it('takes who may issue from the contract alone', () => {
        const gone = person({ address: 'G-GONE', memberId: null, mayIssue: false });
        const left = person({ address: 'G-LEFT', memberId: null, mayIssue: false });
        const waiting = person({ address: 'G-WAITING' });
        expect(mergeStaffWallets(['G-UNKNOWN', 'G-LEFT'], [gone, left, waiting])).toEqual([
            { address: 'G-UNKNOWN', canIssue: true, person: null },
            // Still on the contract, so it must be shown even though they left.
            { address: 'G-LEFT', canIssue: true, person: left },
            { address: 'G-WAITING', canIssue: false, person: waiting },
        ]);
    });
});
