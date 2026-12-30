import { describe, expect, it } from 'vitest';
import { findStudentIdsByWallet } from '../src/lib/studentWalletLink';
import { createFakeSupabase } from './helpers/fakeSupabase';

const WALLET = 'GSTUDENT';

describe('matching a credential to a student by wallet', () => {
    const students = [
        { id: 'theirs', wallet_address: WALLET, institution_id: 'other' },
        { id: 'ours', wallet_address: WALLET, institution_id: 'issuer' },
    ];

    it("uses only the issuing institution's own list", async () => {
        const { client } = createFakeSupabase({ students });
        expect(await findStudentIdsByWallet(client, [WALLET], 'issuer')).toEqual(new Map([[WALLET, 'ours']]));
        expect((await findStudentIdsByWallet(client, [WALLET], 'third')).size).toBe(0);
    });

    it('matches nobody when the issuer is unknown or there are no wallets', async () => {
        const { client } = createFakeSupabase({ students });
        expect((await findStudentIdsByWallet(client, [WALLET], null)).size).toBe(0);
        expect((await findStudentIdsByWallet(client, [], 'issuer')).size).toBe(0);
        expect(client.from).not.toHaveBeenCalled();
    });
});
