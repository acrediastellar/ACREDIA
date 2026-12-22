import {
    Contract,
    Keypair,
    Operation,
    SorobanDataBuilder,
    TransactionBuilder,
    rpc,
    xdr,
} from '@stellar/stellar-sdk';

/*
 * Rent for the contract's own program: its instance entry and its code.
 *
 * The contract extends these only in their last days (INSTANCE_* in
 * contracts/src/lib.rs), so this keeper pays the routine rent. It renews at
 * ~30 days left, to ~60 days. A new mainnet deployment starts with ~120.
 */
export const PROGRAM_RENEW_BELOW_LEDGERS = 518_400;
export const PROGRAM_EXTEND_TO_LEDGERS = 1_036_800;

/**
 * Refuses a renewal above this. Mainnet costs about 7 XLM; rent rises steeply
 * once a network holds more contract data than its target, as testnet does.
 */
export const DEFAULT_MAX_PROGRAM_RENT_XLM = 25;

const STROOPS_PER_XLM = 10_000_000;

export type ProgramRenewal = 'not_needed' | 'renewed' | 'too_expensive' | 'failed';

export interface ProgramTtlResult {
    /** Ledgers left before the program is archived, after any renewal. */
    remainingLedgers: number | null;
    renewal: ProgramRenewal;
    /** Quoted cost, when a renewal was needed. */
    costXlm: number | null;
}

export async function submitAndConfirm(
    server: rpc.Server,
    transaction: Parameters<rpc.Server['sendTransaction']>[0],
    label: string,
): Promise<void> {
    const sent = await server.sendTransaction(transaction);
    if (sent.status === 'ERROR') throw new Error(`Submission failed for ${label}`);
    for (let attempt = 0; attempt < 10; attempt++) {
        const confirmed = await server.getTransaction(sent.hash);
        if (confirmed.status === rpc.Api.GetTransactionStatus.SUCCESS) return;
        if (confirmed.status === rpc.Api.GetTransactionStatus.FAILED) break;
        await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
    throw new Error(`Transaction ${sent.hash} did not confirm for ${label}`);
}

/** The instance and code ledger keys, and how long the first of them has left. */
async function readProgram(server: rpc.Server, contractId: string) {
    const instanceKey = new Contract(contractId).getFootprint();
    const instance = await server.getLedgerEntries(instanceKey);
    const data = instance.entries[0]?.val;
    if (data?.type !== 'contractData' || data.contractData.val.type !== 'scvContractInstance') {
        throw new Error('Contract instance not found');
    }
    const { executable } = data.contractData.val.instance;
    if (executable.type !== 'contractExecutableWasm') throw new Error('Contract has no WASM code');

    const codeKey = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: executable.wasmHash }));
    const keys = [instanceKey, codeKey];
    const { entries, latestLedger } = await server.getLedgerEntries(...keys);
    const ends = entries.map((entry) => entry.liveUntilLedgerSeq);
    if (ends.length !== keys.length || ends.some((end) => end === undefined)) {
        throw new Error('Contract instance or code TTL unavailable');
    }
    return { keys, remaining: Math.min(...(ends as number[])) - latestLedger };
}

/** Renews the program's rent if it is due and affordable. */
export async function renewProgramTtl(args: {
    server: rpc.Server;
    contractId: string;
    signer: Keypair;
    networkPassphrase: string;
    fee: string;
    maxCostXlm: number;
}): Promise<ProgramTtlResult> {
    const { server, contractId, signer, networkPassphrase, fee, maxCostXlm } = args;
    const { keys, remaining } = await readProgram(server, contractId);
    if (remaining >= PROGRAM_RENEW_BELOW_LEDGERS) {
        return { remainingLedgers: remaining, renewal: 'not_needed', costXlm: null };
    }

    const transaction = new TransactionBuilder(await server.getAccount(signer.publicKey()), {
        fee,
        networkPassphrase,
    })
        .addOperation(Operation.extendFootprintTtl({ extendTo: PROGRAM_EXTEND_TO_LEDGERS }))
        .setSorobanData(new SorobanDataBuilder().setReadOnly(keys).build())
        .setTimeout(60)
        .build();
    const simulation = await server.simulateTransaction(transaction);
    if (rpc.Api.isSimulationError(simulation)) throw new Error('Program TTL simulation failed');

    const costXlm = Number(simulation.minResourceFee) / STROOPS_PER_XLM;
    if (costXlm > maxCostXlm) {
        return { remainingLedgers: remaining, renewal: 'too_expensive', costXlm };
    }

    const prepared = rpc.assembleTransaction(transaction, simulation).build();
    prepared.sign(signer);
    await submitAndConfirm(server, prepared, 'program TTL');
    return { remainingLedgers: PROGRAM_EXTEND_TO_LEDGERS, renewal: 'renewed', costXlm };
}
