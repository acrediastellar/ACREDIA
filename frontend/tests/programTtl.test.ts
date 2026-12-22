import { Account, Keypair, Networks, SorobanDataBuilder, StrKey, rpc, xdr } from '@stellar/stellar-sdk';
import { describe, expect, it, vi } from 'vitest';
import { inclusionFee } from '../src/lib/inclusionFee';
import { PROGRAM_EXTEND_TO_LEDGERS, PROGRAM_RENEW_BELOW_LEDGERS, renewProgramTtl } from '../src/lib/programTtl';

const CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 7));
const LATEST = 1_000;

/** An RPC stand-in: the program's two entries, and a quoted renewal cost. */
function network(instanceLeft: number, codeLeft: number, costXlm = 7) {
    const instance = {
        liveUntilLedgerSeq: LATEST + instanceLeft,
        val: {
            type: 'contractData',
            contractData: {
                val: {
                    type: 'scvContractInstance',
                    instance: { executable: { type: 'contractExecutableWasm', wasmHash: new xdr.Hash(Buffer.alloc(32, 1)) } },
                },
            },
        },
    };
    const code = { liveUntilLedgerSeq: LATEST + codeLeft, val: { type: 'contractCode' } };
    const sendTransaction = vi.fn(async (_tx: unknown) => ({ status: 'PENDING', hash: 'h' }));
    const server = {
        getLedgerEntries: async (...keys: unknown[]) => ({
            latestLedger: LATEST,
            entries: [instance, code].slice(0, keys.length),
        }),
        getAccount: async (id: string) => new Account(id, '1'),
        simulateTransaction: async () => ({
            _parsed: true,
            latestLedger: LATEST,
            minResourceFee: String(costXlm * 10_000_000),
            transactionData: new SorobanDataBuilder(),
            events: [],
        }),
        sendTransaction,
        getTransaction: async () => ({ status: rpc.Api.GetTransactionStatus.SUCCESS }),
    } as unknown as rpc.Server;
    return { server, sendTransaction };
}

function renew(server: rpc.Server) {
    return renewProgramTtl({
        server,
        contractId: CONTRACT,
        signer: Keypair.random(),
        networkPassphrase: Networks.TESTNET,
        fee: '100',
        maxCostXlm: 25,
    });
}

describe('program rent', () => {
    it('pays nothing while both entries have enough life left', async () => {
        const { server, sendTransaction } = network(PROGRAM_RENEW_BELOW_LEDGERS, PROGRAM_RENEW_BELOW_LEDGERS);
        expect(await renew(server)).toEqual({ remainingLedgers: PROGRAM_RENEW_BELOW_LEDGERS, renewal: 'not_needed', costXlm: null });
        expect(sendTransaction).not.toHaveBeenCalled();
    });

    it('renews when only the code is running out', async () => {
        const { server, sendTransaction } = network(2_000_000, 1_000);
        expect(await renew(server)).toEqual({ remainingLedgers: PROGRAM_EXTEND_TO_LEDGERS, renewal: 'renewed', costXlm: 7 });
        expect(sendTransaction).toHaveBeenCalledTimes(1);
    });

    it('never spends more than the cap', async () => {
        const { server, sendTransaction } = network(1_000, 1_000, 22_000);
        expect(await renew(server)).toEqual({ remainingLedgers: 1_000, renewal: 'too_expensive', costXlm: 22_000 });
        expect(sendTransaction).not.toHaveBeenCalled();
    });
});

describe('inclusion fee bid', () => {
    const quoting = (p90: string) => ({ getFeeStats: async () => ({ sorobanInclusionFee: { p90 } }) }) as unknown as rpc.Server;

    it.each([
        ['0', '100'],
        ['2500', '2500'],
        ['99999999', '100000'],
        ['nonsense', '100'],
    ])('for a network p90 of %s bids %s', async (p90, bid) => {
        expect(await inclusionFee(quoting(p90))).toBe(bid);
    });

    it('falls back to the minimum when the network gives no stats', async () => {
        const server = { getFeeStats: async () => { throw new Error('down'); } } as unknown as rpc.Server;
        expect(await inclusionFee(server)).toBe('100');
    });
});
