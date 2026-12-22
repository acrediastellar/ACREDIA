import type { rpc } from '@stellar/stellar-sdk';

const MIN_INCLUSION_FEE = 100;
const MAX_INCLUSION_FEE = 100_000; // 0.01 XLM

/** A bid that keeps pace with the network, capped so a spike stays affordable. */
export async function inclusionFee(server: rpc.Server): Promise<string> {
    try {
        const { sorobanInclusionFee } = await server.getFeeStats();
        const bid = Number(sorobanInclusionFee.p90);
        if (!Number.isFinite(bid)) return String(MIN_INCLUSION_FEE);
        return String(Math.min(MAX_INCLUSION_FEE, Math.max(MIN_INCLUSION_FEE, Math.ceil(bid))));
    } catch {
        return String(MIN_INCLUSION_FEE);
    }
}
