import { normalizeTransactionHash } from './adminAuthorizationVerification';
import { hasContractEvent } from './credentialConfirmation';
import { sorobanServer } from './sorobanServer';
import { getContractAddress } from './stellar';

export type OwnerTransactionResult =
    | { ok: true; transactionHash: string; closedAtIso: string }
    | { ok: false; error: string; status: number };

/**
 * Confirms that a transaction really made the contract emit `event` (for
 * `subject`, when the event has one). The contract only emits these events for
 * its owner (or, for `paused`, its guardian), so this proves who acted, not
 * only what the browser claims.
 */
export async function verifyOwnerTransaction(
    hashInput: unknown,
    event: string,
    subject?: string,
): Promise<OwnerTransactionResult> {
    const transactionHash = normalizeTransactionHash(hashInput);
    if (!transactionHash) {
        return { ok: false, error: 'A valid transaction hash is required', status: 400 };
    }

    let transaction;
    try {
        transaction = await sorobanServer.getTransaction(transactionHash);
    } catch {
        return { ok: false, error: 'Could not reach the Stellar network. Try again.', status: 503 };
    }

    if (transaction.status === 'NOT_FOUND') {
        return { ok: false, error: 'The network has not confirmed this transaction yet. Try again.', status: 409 };
    }
    if (
        transaction.status !== 'SUCCESS' ||
        !hasContractEvent(transaction, getContractAddress('CREDENTIAL_NFT'), event, subject)
    ) {
        return { ok: false, error: 'This transaction does not confirm the action', status: 422 };
    }
    return {
        ok: true,
        transactionHash,
        closedAtIso: new Date(transaction.createdAt * 1000).toISOString(),
    };
}
