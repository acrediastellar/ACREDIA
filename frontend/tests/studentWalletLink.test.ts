import { describe, expect, it } from 'vitest';
import { findStudentIdByWallet, findWalletsByAccount } from '../src/lib/studentWalletLink';
import { createFakeSupabase } from './helpers/fakeSupabase';

const WALLET = 'GSTUDENT';
const tables = () => ({
    student_wallets: [{ auth_user_id: 'account', wallet_address: WALLET }],
    students: [
        { id: 'theirs', auth_user_id: 'account', institution_id: 'other' },
        { id: 'ours', auth_user_id: 'account', institution_id: 'issuer' },
    ],
});

describe('matching a credential to a student by wallet', () => {
    it("uses only the issuing institution's own list", async () => {
        const { client } = createFakeSupabase(tables());
        expect(await findStudentIdByWallet(client, WALLET, 'issuer')).toBe('ours');
        expect(await findStudentIdByWallet(client, WALLET, 'third')).toBeNull();
        expect(await findStudentIdByWallet(client, 'GUNKNOWN', 'issuer')).toBeNull();
    });

    it('matches nobody when the issuer is unknown or there is no wallet', async () => {
        const { client } = createFakeSupabase(tables());
        expect(await findStudentIdByWallet(client, WALLET, null)).toBeNull();
        expect(await findStudentIdByWallet(client, null, 'issuer')).toBeNull();
        expect(client.from).not.toHaveBeenCalled();
    });
});

describe('finding linked wallets', () => {
    it('skips students without an account and asks for each account once', async () => {
        const { client } = createFakeSupabase(tables());
        const wallets = await findWalletsByAccount(client, [null, 'account', 'account', 'no-wallet']);
        expect(wallets).toEqual(new Map([['account', WALLET]]));
        expect(client.from).toHaveBeenCalledTimes(1);
    });
});
