import { e2eLedgerReads, e2eLedgerWrites, isE2eSigner } from './e2eLedger';
import type { StellarSigner } from './stellarSigner';
import type { BatchIssueOutcome } from './contracts';

type Operations = {
    get_owner: { args: []; result: string };
    is_authorized_issuer: { args: [address: string]; result: boolean };
    authorize_issuer: { args: [address: string]; result: string };
    issue_credential: { args: [institutionWallet: string]; result: { tokenId: string; transactionHash: string } };
    batch_issue_credential: { args: [count: number, institutionWallet: string]; result: BatchIssueOutcome };
    revoke_credential: { args: [tokenId: string]; result: string };
    revoke_issuer: { args: [address: string]; result: string };
    set_paused: { args: [paused: boolean]; result: string };
    set_guardian: { args: [guardian: string | null]; result: string };
    cancel_owner_transfer: { args: []; result: string };
    get_operators: { args: [institutionWallet: string]; result: string[] | 'unsupported' };
    set_operator: { args: [staffWallet: string, allowed: boolean]; result: string };
    admin_revoke_credential: { args: [tokenId: string]; result: string };
};

/**
 * The only switch between the test ledger and real execution. Contract helpers
 * supply a lazy real implementation so fake fixture addresses never reach XDR
 * encoding. Reads have no signer; writes use the explicit fake signer marker,
 * never merely the presence of browser test state.
 */
export async function executeLedgerOperation<M extends keyof Operations>(
    method: M,
    args: Operations[M]['args'],
    signer: StellarSigner | undefined,
    real: () => Promise<Operations[M]['result']>,
): Promise<Operations[M]['result']> {
    if (signer && !isE2eSigner(signer)) return real();

    let result: Operations[keyof Operations]['result'] | null;
    switch (method) {
        case 'get_owner':
            result = e2eLedgerReads.contractOwner();
            break;
        case 'is_authorized_issuer':
            result = e2eLedgerReads.isAuthorizedIssuer(args[0] as string);
            break;
        case 'get_operators':
            result = e2eLedgerReads.staffWallets();
            break;
        case 'set_operator':
            if (!signer) throw new Error('A signer is required for contract writes.');
            result = e2eLedgerWrites.setStaffWallet(args[0] as string, args[1] as boolean);
            break;
        case 'authorize_issuer':
            if (!signer) throw new Error('A signer is required for contract writes.');
            result = e2eLedgerWrites.authorizeIssuer(signer.address, args[0] as string);
            break;
        case 'issue_credential':
            if (!signer) throw new Error('A signer is required for contract writes.');
            result = e2eLedgerWrites.issueCredential(signer.address, args[0] as string);
            break;
        case 'batch_issue_credential': {
            if (!signer) throw new Error('A signer is required for contract writes.');
            const count = args[0] as number;
            const { transactionHash, startTokenId } = e2eLedgerWrites.batchIssueCredential(
                signer.address,
                count,
                args[1] as string,
            );
            result = {
                transactionHash,
                results: Array.from({ length: count }, (_, index) => ({
                    index,
                    success: true,
                    tokenId: String(startTokenId + index),
                    errorCode: null,
                })),
            };
            break;
        }
        case 'revoke_issuer':
            if (!signer) throw new Error('A signer is required for contract writes.');
            result = e2eLedgerWrites.revokeIssuer(args[0] as string);
            break;
        case 'set_paused':
            if (!signer) throw new Error('A signer is required for contract writes.');
            result = e2eLedgerWrites.setPaused(args[0] as boolean);
            break;
        case 'set_guardian':
            if (!signer) throw new Error('A signer is required for contract writes.');
            result = e2eLedgerWrites.setGuardian(args[0] as string | null);
            break;
        case 'cancel_owner_transfer':
            if (!signer) throw new Error('A signer is required for contract writes.');
            result = e2eLedgerWrites.cancelOwnerTransfer();
            break;
        case 'admin_revoke_credential':
        case 'revoke_credential':
            if (!signer) throw new Error('A signer is required for contract writes.');
            result = e2eLedgerWrites.revokeCredential(args[0] as string);
            break;
        default:
            throw new Error(`Unsupported ledger operation: ${method}`);
    }

    return result === null ? real() : (result as Operations[M]['result']);
}
