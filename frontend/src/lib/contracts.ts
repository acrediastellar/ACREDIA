import { inclusionFee } from './inclusionFee';
import {
    Account,
    Address,
    Contract,
    nativeToScVal,
    scValToNative,
    StrKey,
    TimeoutInfinite,
    TransactionBuilder,
    xdr,
} from '@stellar/stellar-sdk';
import { activeNetwork, getContractAddress } from './stellar';
import { sorobanServer } from './sorobanServer';
import { debugLog, debugWarn, captureException } from './debug';
import { generateCanonicalCredentialHash } from './credentialHash';
import { credentialHashHexToScVal } from './credentialHashEncoding';
import { executeLedgerOperation } from './ledgerGateway';
import type { StellarSigner } from './stellarSigner';
import {
    WalletNetworkMismatchError,
    WalletUserRejectedError,
    WALLET_MESSAGES,
    isNetworkMismatchError,
} from './wallet/types';

export interface CredentialMetadata {
    studentAddress: string;
    credentialHash: string;
    issuerAddress: string;
    issuedAt: number;
    /** Unix seconds, or null when the credential never expires. */
    expiresAt: number | null;
}

/**
 * Encodes the contract's `Option<u64>` expiry: `None` is ScVal void, `Some`
 * is the bare u64 (Unix seconds).
 */
export function expiresAtToScVal(expiresAt: number | null): xdr.ScVal {
    return expiresAt === null
        ? xdr.ScVal.scvVoid()
        : nativeToScVal(BigInt(expiresAt), { type: 'u64' });
}

/** `Option<Address>`: the student's wallet, or nothing if they have not linked one. */
export function optionalAddressToScVal(address: string | null): xdr.ScVal {
    return address === null ? xdr.ScVal.scvVoid() : new Address(address).toScVal();
}

export type ContractProgressStage =
    | 'simulating'
    | 'awaiting-signature'
    | 'submitting'
    | 'confirming';

export type ContractProgressCallback = (stage: ContractProgressStage, txHash?: string) => void;

interface ContractInvocationResult<T = unknown> {
    transactionHash: string;
    returnValue: T | null;
}

/**
 * Poll for transaction confirmation after sendTransaction()
 * Soroban transactions are async — sendTransaction() only queues them.
 */
async function waitForConfirmation(hash: string, maxAttempts = 20): Promise<unknown> {
    for (let i = 0; i < maxAttempts; i++) {
        await new Promise((res) => setTimeout(res, 1500));
        let response;
        try {
            response = await sorobanServer.getTransaction(hash);
        } catch (error) {
            // Already submitted: a dropped poll says nothing about the outcome.
            debugWarn('Could not poll for confirmation; trying again.', error);
            continue;
        }

        if (response.status === 'SUCCESS') {
            return response;
        }

        if (response.status === 'FAILED') {
            const resultMeta = (response as unknown as { resultMetaXdr?: string }).resultMetaXdr;
            throw new Error(
                `Transaction FAILED on-chain.\n` +
                    `Hash: ${hash}\n` +
                    `Result: ${resultMeta || 'No result metadata available'}`,
            );
        }

        debugLog(`Waiting for transaction confirmation (attempt ${i + 1}).`);
    }

    throw new Error(
        `Transaction ${hash} was submitted but not confirmed after ${maxAttempts} attempts. ` +
            'It may still go through, so check it before trying again.',
    );
}

const SUBMIT_RETRY_DELAYS_MS = [1_000, 2_000, 4_000];

/**
 * Submits a signed transaction and returns its hash.
 *
 * A failed request does not mean the network did not get the transaction, and
 * a caller told "failed" would sign a second one and, say, issue a credential
 * twice. The same signed transaction can only ever apply once, so it is sent
 * again, and an error after a lost reply is checked against the ledger first.
 */
async function submitSignedTransaction(signedXdr: string): Promise<string> {
    const signedTx = TransactionBuilder.fromXDR(signedXdr, activeNetwork.networkPassphrase);
    const localHash = Buffer.from(signedTx.hash()).toString('hex');
    let replyLost = false;

    for (let attempt = 0; ; attempt++) {
        try {
            const response = await sorobanServer.sendTransaction(signedTx as never);
            if (response.status === 'ERROR') {
                if (replyLost) {
                    const known = await sorobanServer.getTransaction(localHash);
                    if (known.status !== 'NOT_FOUND') return localHash;
                }
                throw new SubmissionRejectedError(
                    `Submission failed: ${response.errorResult?.toXDR('base64') || 'Unknown error'}`,
                );
            }
            if (response.status !== 'TRY_AGAIN_LATER') return response.hash;
        } catch (error) {
            if (error instanceof SubmissionRejectedError) throw error;
            debugWarn('Could not submit the transaction; trying again.', error);
            replyLost = true;
        }

        if (attempt >= SUBMIT_RETRY_DELAYS_MS.length) {
            if (!replyLost) {
                throw new Error('The Stellar network is busy and did not accept this. Try again shortly.');
            }
            // It may have arrived. Confirmation polling settles it.
            return localHash;
        }
        await new Promise((resolve) => setTimeout(resolve, SUBMIT_RETRY_DELAYS_MS[attempt]));
    }
}

class SubmissionRejectedError extends Error {}

/** `ContractError::ContractPaused` (code 10) as Soroban reports it in a simulation error. */
const CONTRACT_PAUSED_ERROR = /Error\(Contract, #?10\)/;

/** What a refusal by the contract means to the person signing (codes: contracts/src/lib.rs). */
const CONTRACT_REFUSALS: Record<string, string> = {
    '2': 'This wallet is not authorized by Acredia, so it cannot issue or revoke credentials: {wallet}. Connect your institution’s authorized wallet, or contact Acredia.',
    '3': 'This exact credential has already been issued.',
    '4': 'This credential was not found on Stellar.',
    '5': 'This credential has already been revoked.',
    '6': 'Only the wallet that issued this credential, or the institution’s main wallet, can revoke it.',
    '18': 'The expiry date must be in the future.',
    '19': 'No emergency wallet is set.',
    '20': 'This wallet cannot issue or revoke for your institution: {wallet}. An owner can add it on the Team page.',
    '21': 'Your institution already has the most staff wallets allowed. Remove one first.',
    '22': 'This is your institution’s main wallet. It can already issue.',
};

/**
 * Shown when the contract's emergency pause is engaged
 * (docs/ops/incident-response.md). A pause is a deliberate, temporary
 * operator decision, so it must not read as a broken wallet or a bug.
 */
export const CONTRACT_PAUSED_MESSAGE =
    'Acredia has temporarily paused credential issuance and revocation while an incident is handled. ' +
    'Existing credentials remain verifiable, and nothing was submitted. ' +
    'Please try again once Acredia confirms service has resumed.';

const MAX_TRANSACTION_FEE_STROOPS = 4_294_967_295;

/**
 * Builds, simulates, signs and submits one contract call.
 *
 * Exported for tests: with a keypair signer this runs end-to-end against a
 * stubbed RPC, with no browser and no wallet extension involved
 * (ACREDIA-STELLAR#3).
 */
export async function invokeContractMethod(
    contractId: string,
    method: string,
    args: xdr.ScVal[],
    signer: StellarSigner,
    onProgress?: ContractProgressCallback,
): Promise<ContractInvocationResult> {
    const signerAddress = signer.address;
    const contract = new Contract(contractId);
    const [sourceAccount, fee] = await Promise.all([
        sorobanServer.getAccount(signerAddress),
        inclusionFee(sorobanServer),
    ]);

    const txBuilder = new TransactionBuilder(sourceAccount, {
        fee,
        networkPassphrase: activeNetwork.networkPassphrase,
    })
        .addOperation(contract.call(method, ...args))
        .setTimeout(300);

    const transaction = txBuilder.build();

    onProgress?.('simulating');
    debugLog(`Simulating contract method "${method}".`);
    const simResult = await sorobanServer.simulateTransaction(transaction as never);

    if ('error' in simResult) {
        const errStr = String((simResult as unknown as { error?: unknown }).error);
        if (CONTRACT_PAUSED_ERROR.test(errStr)) {
            throw new Error(CONTRACT_PAUSED_MESSAGE);
        }
        const refusal = CONTRACT_REFUSALS[/Error\(Contract, #?(\d+)\)/.exec(errStr)?.[1] ?? ''];
        if (refusal) {
            throw new Error(refusal.replace('{wallet}', signerAddress));
        }

        throw new Error(`Simulation failed: ${errStr}`);
    }

    // A transaction's fee is a 32-bit number, so a higher one cannot be paid.
    const resourceFee = Number((simResult as { minResourceFee?: string }).minResourceFee ?? 0);
    if (resourceFee + Number(fee) > MAX_TRANSACTION_FEE_STROOPS) {
        throw new Error(
            `The Stellar network fee for this is too high right now (about ${Math.ceil(resourceFee / 10_000_000)} XLM), ` +
                'more than one transaction can pay. Nothing was submitted. Try again later, or issue fewer credentials at once.',
        );
    }

    debugLog(`Preparing contract method "${method}".`);
    const preparedTx = await sorobanServer.prepareTransaction(transaction as never);

    onProgress?.('awaiting-signature');
    debugLog('Requesting signature from the signer.');
    let finalXdr: string;
    try {
        // Whoever holds the key — a browser wallet, a keypair in a keeper
        // process, a test — answers the same way: a signed XDR string. This
        // module no longer knows or cares which.
        finalXdr = await signer.signTransaction(preparedTx.toXDR(), {
            networkPassphrase: activeNetwork.networkPassphrase,
        });
    } catch (signError: unknown) {
        if (signError instanceof WalletUserRejectedError) {
            throw signError;
        }
        if (signError instanceof WalletNetworkMismatchError) {
            throw signError;
        }

        const msg = signError instanceof Error ? signError.message : String(signError);

        // Fallback for cancellation if an untyped error was thrown
        if (/cancel|reject|denied|declined/i.test(msg)) {
            throw new WalletUserRejectedError(WALLET_MESSAGES.userCanceled);
        }

        // Fallback for network mismatch: only if error specifically indicates wrong network,
        // NEVER for generic connection errors (e.g. "Network request failed", "Failed to fetch").
        if (isNetworkMismatchError(msg)) {
            throw new WalletNetworkMismatchError(activeNetwork.networkName, null);
        }

        throw new Error(WALLET_MESSAGES.signingFailed(msg), { cause: signError });
    }

    onProgress?.('submitting');
    debugLog('Submitting signed transaction to Stellar.');
    const transactionHash = await submitSignedTransaction(finalXdr);

    // Wait for on-chain confirmation
    onProgress?.('confirming', transactionHash);
    debugLog(`⏳ Waiting for confirmation (hash: ${transactionHash})...`);
    const confirmation = await waitForConfirmation(transactionHash);
    debugLog(`✅ ${method} confirmed on-chain.`);

    return {
        transactionHash,
        returnValue: decodeTransactionReturnValue(confirmation),
    };
}
function decodeTransactionReturnValue(confirmation: unknown): unknown | null {
    const returnValue = (confirmation as { returnValue?: unknown })?.returnValue;
    if (!returnValue) {
        return null;
    }

    try {
        if (typeof returnValue === 'string') {
            return scValToNative(xdr.ScVal.fromXDR(returnValue, 'base64'));
        }

        return scValToNative(returnValue as xdr.ScVal);
    } catch (error) {
        captureException(error, { context: 'decodeReturnValue' });
        return null;
    }
}

export function normalizeTokenId(returnValue: unknown): string {
    if (typeof returnValue === 'bigint') {
        return returnValue.toString();
    }

    if (typeof returnValue === 'number' && Number.isSafeInteger(returnValue) && returnValue >= 0) {
        return String(returnValue);
    }

    if (typeof returnValue === 'string' && /^\d+$/.test(returnValue)) {
        return returnValue;
    }

    throw new Error('Credential transaction confirmed but did not return a valid token ID');
}

/**
 * Defensive shape extraction across Soroban RPC versions (SDK 15 -> 17).
 *
 * Retained workaround: Different Soroban RPC versions and test mock environments
 * format simulation responses under varying keys (`sim.result.retval`,
 * `sim.result.result.retval`, `sim.retval`, or `sim.result.xdr.retval`).
 * Rather than assuming a single shape that breaks against divergent RPC endpoints,
 * we probe each known format in priority order, then decode base64 or ScVal objects.
 * Covered by unit tests in `tests/contracts.test.ts`.
 */
export function getSorobanTransactionResult(simResult: unknown): unknown {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sim = simResult as any;
    const rawResult =
        sim?.result?.retval ||
        sim?.result?.result?.retval ||
        sim?.retval ||
        sim?.result?.xdr?.retval;

    if (rawResult == null) {
        return null;
    }

    try {
        if (typeof rawResult === 'string') {
            const scval = xdr.ScVal.fromXDR(rawResult, 'base64');
            return scValToNative(scval);
        }

        if (xdr.ScVal.is(rawResult)) {
            return scValToNative(rawResult);
        }

        return rawResult;
    } catch (e) {
        captureException(e, { context: 'getSorobanTransactionResult' });
        return null;
    }
}

async function simulateCall(
    contractId: string,
    method: string,
    args: unknown[],
    sourceAddress: string,
) {
    const contract = new Contract(contractId);
    let sourceAccount;

    try {
        sourceAccount = await sorobanServer.getAccount(sourceAddress);
    } catch {
        sourceAccount = new Account(sourceAddress, '0');
    }

    const txBuilder = new TransactionBuilder(sourceAccount, {
        fee: '100',
        networkPassphrase: activeNetwork.networkPassphrase,
    })
        .addOperation(contract.call(method, ...(args as xdr.ScVal[])))
        .setTimeout(TimeoutInfinite);
    return sorobanServer.simulateTransaction(txBuilder.build() as never);
}

async function simulateRead(
    contractId: string,
    method: string,
    args: unknown[] = [],
    sourceAddress: string,
): Promise<unknown> {
    const sim = await simulateCall(contractId, method, args, sourceAddress);
    if ('error' in sim) {
        debugWarn('simulateRead failed.', (sim as unknown as { error?: string }).error);
        return null;
    }

    return getSorobanTransactionResult(sim);
}

/**
 * Reads the contract owner.
 *
 * Takes an address rather than a signer: this only simulates, never submits,
 * and one caller is a server route with no wallet at all. A signer here would
 * be a dependency nobody could satisfy.
 */
export async function getContractOwner(callerAddress: string): Promise<string> {
    return executeLedgerOperation('get_owner', [], undefined, async () => {
        const contractId = getContractAddress('CREDENTIAL_NFT');
        if (!contractId) {
            debugWarn('Contract address is unavailable while loading owner.');
            return '';
        }

        try {
            const result = await simulateRead(contractId, 'get_owner', [], callerAddress);
            return (result as string) || '';
        } catch (error: unknown) {
            debugWarn(
                'Failed to load contract owner.',
                error instanceof Error ? error.message : String(error),
            );
            return '';
        }
    });
}

/** Reads an issuer's authorization. Read-only, so it takes an address, not a signer. */
/**
 * Throws when the contract could not be read: "unknown" must never be shown as
 * "not authorized", which would send an institution to fix a problem it lacks.
 */
export async function isAuthorizedIssuer(
    issuerAddress: string,
    callerAddress: string,
): Promise<boolean> {
    return executeLedgerOperation('is_authorized_issuer', [issuerAddress], undefined, async () => {
        const contractId = getContractAddress('CREDENTIAL_NFT');

        try {
            const result = await simulateRead(
                contractId,
                'is_authorized_issuer',
                [new Address(issuerAddress).toScVal()],
                callerAddress,
            );
            if (typeof result === 'boolean') return result;
        } catch (error) {
            debugWarn('Failed to check issuer authorization.', error);
        }
        throw new Error(
            'Could not reach the Stellar network to check issuing rights. Nothing was signed. Try again in a moment.',
        );
    });
}

export async function authorizeIssuer(
    admin: StellarSigner,
    issuerAddress: string,
    onProgress?: ContractProgressCallback,
): Promise<string> {
    return executeLedgerOperation('authorize_issuer', [issuerAddress], admin, async () => {
        const contractId = getContractAddress('CREDENTIAL_NFT');
        const args = [new Address(issuerAddress).toScVal()];
        const result = await invokeContractMethod(contractId, 'authorize_issuer', args, admin, onProgress);
        return result.transactionHash;
    });
}

/** Withdraws an issuer's right to issue. Credentials already issued stay valid. */
export async function revokeIssuer(
    admin: StellarSigner,
    issuerAddress: string,
    onProgress?: ContractProgressCallback,
): Promise<string> {
    return executeLedgerOperation('revoke_issuer', [issuerAddress], admin, async () => {
        const result = await invokeContractMethod(
            getContractAddress('CREDENTIAL_NFT'),
            'revoke_issuer',
            [new Address(issuerAddress).toScVal()],
            admin,
            onProgress,
        );
        return result.transactionHash;
    });
}

/**
 * Stops, or resumes, issuing and revoking by every institution. The guardian
 * signs its own call, which can only pause.
 */
export async function setContractPaused(
    admin: StellarSigner,
    paused: boolean,
    asGuardian = false,
    onProgress?: ContractProgressCallback,
): Promise<string> {
    return executeLedgerOperation('set_paused', [paused], admin, async () => {
        const result = await invokeContractMethod(
            getContractAddress('CREDENTIAL_NFT'),
            !paused ? 'unpause' : asGuardian ? 'guardian_pause' : 'pause',
            [],
            admin,
            onProgress,
        );
        return result.transactionHash;
    });
}

/** Sets the emergency pause key, or removes it with null. */
export async function setContractGuardian(
    admin: StellarSigner,
    guardian: string | null,
    onProgress?: ContractProgressCallback,
): Promise<string> {
    return executeLedgerOperation('set_guardian', [guardian], admin, async () => {
        const result = await invokeContractMethod(
            getContractAddress('CREDENTIAL_NFT'),
            'set_guardian',
            [guardian ? new Address(guardian).toScVal() : xdr.ScVal.scvVoid()],
            admin,
            onProgress,
        );
        return result.transactionHash;
    });
}

/** Withdraws an ownership transfer that has not been accepted. */
export async function cancelOwnerTransfer(
    admin: StellarSigner,
    onProgress?: ContractProgressCallback,
): Promise<string> {
    return executeLedgerOperation('cancel_owner_transfer', [], admin, async () => {
        const result = await invokeContractMethod(
            getContractAddress('CREDENTIAL_NFT'),
            'cancel_owner_transfer',
            [],
            admin,
            onProgress,
        );
        return result.transactionHash;
    });
}

/**
 * Revokes any credential as the platform, not its issuer. Permanent, and
 * recorded on-chain as a platform revocation (docs/decisions/0004).
 */
export async function platformRevokeCredential(
    admin: StellarSigner,
    tokenId: string,
    onProgress?: ContractProgressCallback,
): Promise<string> {
    const validatedTokenId = normalizeTokenId(tokenId);
    return executeLedgerOperation('admin_revoke_credential', [validatedTokenId], admin, async () => {
        const result = await invokeContractMethod(
            getContractAddress('CREDENTIAL_NFT'),
            'admin_revoke_credential',
            [nativeToScVal(BigInt(validatedTokenId), { type: 'u64' })],
            admin,
            onProgress,
        );
        return result.transactionHash;
    });
}

/** Mirrors MAX_OPERATORS in contracts/src/lib.rs. */
export const CONTRACT_MAX_STAFF_WALLETS = 20;

/** Soroban's error for a function the contract does not have. */
const NO_SUCH_FUNCTION = /Error\(WasmVm, MissingValue\)/;

/**
 * The staff wallets that may issue for an institution (docs/decisions/0015),
 * or 'unsupported' when the deployed contract predates them.
 *
 * Throws when the contract could not be read, for the same reason as
 * {@link isAuthorizedIssuer}.
 */
export async function getStaffWallets(
    institutionWallet: string,
): Promise<string[] | 'unsupported'> {
    return executeLedgerOperation('get_operators', [institutionWallet], undefined, async () => {
        const contractId = getContractAddress('CREDENTIAL_NFT');
        try {
            const sim = await simulateCall(
                contractId,
                'get_operators',
                [new Address(institutionWallet).toScVal()],
                institutionWallet,
            );
            if ('error' in sim) {
                if (NO_SUCH_FUNCTION.test(String(sim.error))) return 'unsupported';
            } else {
                const wallets = getSorobanTransactionResult(sim);
                if (Array.isArray(wallets)) return wallets.map(String);
            }
        } catch (error) {
            debugWarn('Failed to read the staff wallets.', error);
        }
        throw new Error('Could not reach the Stellar network to check staff wallets. Try again in a moment.');
    });
}

/** Lets a staff wallet issue, or stops it. Signed by the institution's main wallet. */
export async function setStaffWallet(
    institution: StellarSigner,
    staffWallet: string,
    allowed: boolean,
    onProgress?: ContractProgressCallback,
): Promise<string> {
    return executeLedgerOperation('set_operator', [staffWallet, allowed], institution, async () => {
        const result = await invokeContractMethod(
            getContractAddress('CREDENTIAL_NFT'),
            allowed ? 'add_operator' : 'remove_operator',
            [new Address(institution.address).toScVal(), new Address(staffWallet).toScVal()],
            institution,
            onProgress,
        );
        return result.transactionHash;
    });
}

/**
 * The contract call for a signer acting for an institution. The main wallet
 * uses the original function, so it works with every contract version. Staff
 * use the `operator_*` one, which takes their own wallet first.
 */
function callAs(
    signer: StellarSigner,
    institutionWallet: string,
    method: 'issue_credential' | 'batch_issue_credential' | 'revoke_credential',
    args: xdr.ScVal[],
): { method: string; args: xdr.ScVal[] } {
    if (signer.address === institutionWallet) return { method, args };
    const staffMethods = {
        issue_credential: 'operator_issue',
        batch_issue_credential: 'operator_batch_issue',
        revoke_credential: 'operator_revoke',
    };
    return { method: staffMethods[method], args: [new Address(signer.address).toScVal(), ...args] };
}

/**
 * Issues one credential for `institutionWallet`, signed by it or by one of its
 * staff wallets. Only the hash goes on-chain (review §3.11); `expiresAt` is
 * optional Unix seconds and must be in the future.
 */
export async function issueCredentialOnStellar(
    studentAddress: string | null,
    credentialHash: string,
    expiresAt: number | null,
    signer: StellarSigner,
    institutionWallet: string,
    onProgress?: ContractProgressCallback,
): Promise<{ tokenId: string; transactionHash: string }> {
    return executeLedgerOperation('issue_credential', [institutionWallet], signer, async () => {
        debugLog('Issuing credential on Stellar.');

        const authorized = await isAuthorizedIssuer(institutionWallet, signer.address);
        if (!authorized) {
            throw new Error(
                CONTRACT_REFUSALS['2'].replace('{wallet}', institutionWallet),
            );
        }

        const contractId = getContractAddress('CREDENTIAL_NFT');
        const call = callAs(signer, institutionWallet, 'issue_credential', [
            optionalAddressToScVal(studentAddress),
            new Address(institutionWallet).toScVal(),
            credentialHashHexToScVal(credentialHash),
            expiresAtToScVal(expiresAt),
        ]);

        const result = await invokeContractMethod(contractId, call.method, call.args, signer, onProgress);
        const tokenId = normalizeTokenId(result.returnValue);

        debugLog(`Credential issued on Stellar Network. Token ID: ${tokenId}`);
        debugLog(`Transaction: ${result.transactionHash}`);
        return {
            tokenId,
            transactionHash: result.transactionHash,
        };
    });
}

/** Mirrors MAX_BATCH_SIZE in contracts/src/lib.rs — keep these in sync. */
export const CONTRACT_MAX_BATCH_SIZE = 20;

/** Mirrors ContractError::CredentialAlreadyExists = 3 in contracts/src/lib.rs. */
const CONTRACT_ERROR_CREDENTIAL_ALREADY_EXISTS = 3;
/** Mirrors ContractError::InvalidExpiry = 18 in contracts/src/lib.rs. */
const CONTRACT_ERROR_INVALID_EXPIRY = 18;

export interface BatchCredentialInputItem {
    studentAddress: string | null;
    credentialHash: string; // 64-char sha256 hex
    /** Unix seconds, or null when the credential never expires. */
    expiresAt: number | null;
}

export interface BatchIssueRowResult {
    index: number;
    success: boolean;
    tokenId: string | null; // null when success === false
    errorCode: number | null; // null when success === true
}

export interface BatchIssueOutcome {
    transactionHash: string;
    results: BatchIssueRowResult[];
}

export function describeBatchRowError(errorCode: number | null): string {
    if (errorCode === CONTRACT_ERROR_CREDENTIAL_ALREADY_EXISTS) {
        return 'A credential with this exact hash already exists (duplicate row, or already issued previously).';
    }
    if (errorCode === CONTRACT_ERROR_INVALID_EXPIRY) {
        return 'The expiry date for this row is not in the future.';
    }
    return errorCode == null ? 'Unknown error' : `Contract error ${errorCode}`;
}

/**
 * Builds an ScVal for a Soroban `#[contracttype]` struct. Field keys must be
 * ScVal symbols (not strings), sorted ascending by field name — the
 * generated Rust decoder does a binary_search_by_key over field-name symbols
 * (soroban-sdk-macros' derive_struct), so an unsorted or string-keyed map
 * traps on the host. The generic nativeToScVal(plainObject) must NOT be used
 * for this — it defaults object keys to ScVal.scvString, not scvSymbol.
 */
function structScVal(fields: Record<string, xdr.ScVal>): xdr.ScVal {
    const sortedKeys = Object.keys(fields).sort();
    return xdr.ScVal.scvMap(
        sortedKeys.map(
            (key) =>
                new xdr.ScMapEntry({
                    key: nativeToScVal(key, { type: 'symbol' }),
                    val: fields[key],
                }),
        ),
    );
}

export function batchCredentialInputToScVal(item: BatchCredentialInputItem): xdr.ScVal {
    return structScVal({
        credential_hash: credentialHashHexToScVal(item.credentialHash),
        expires_at: expiresAtToScVal(item.expiresAt),
        student: optionalAddressToScVal(item.studentAddress),
    });
}

function normalizeBatchIssueRow(row: unknown, fallbackIndex: number): BatchIssueRowResult {
    const record = (row ?? {}) as Record<string, unknown>;
    const success = record.success === true;
    const rawIndex = record.index;
    const index =
        typeof rawIndex === 'bigint'
            ? Number(rawIndex)
            : typeof rawIndex === 'number'
              ? rawIndex
              : fallbackIndex;

    return {
        index,
        success,
        tokenId: success ? normalizeTokenId(record.token_id) : null,
        errorCode: success ? null : Number(record.error_code ?? -1),
    };
}

/**
 * Issues up to CONTRACT_MAX_BATCH_SIZE credentials for one institution in
 * one call/signature. A bad row (e.g. a duplicate hash) does not fail the
 * whole call — it comes back as a failed BatchIssueRowResult alongside the
 * successful ones, matching batch_issue_credential's partial-failure
 * semantics on-chain. Callers with more rows than the max must split into
 * multiple sequential calls (see chunkRows in batchCredentialImport.ts).
 */
export async function batchIssueCredentialOnStellar(
    items: BatchCredentialInputItem[],
    signer: StellarSigner,
    institutionWallet: string,
    onProgress?: ContractProgressCallback,
): Promise<BatchIssueOutcome> {
    if (items.length === 0) {
        throw new Error('Cannot issue an empty batch.');
    }
    if (items.length > CONTRACT_MAX_BATCH_SIZE) {
        throw new Error(
            `Batch of ${items.length} exceeds the contract's max batch size of ${CONTRACT_MAX_BATCH_SIZE}.`,
        );
    }

    return executeLedgerOperation('batch_issue_credential', [items.length, institutionWallet], signer, async () => {
        debugLog('Issuing credential batch on Stellar.');

        const authorized = await isAuthorizedIssuer(institutionWallet, signer.address);
        if (!authorized) {
            throw new Error(
                CONTRACT_REFUSALS['2'].replace('{wallet}', institutionWallet),
            );
        }

        const contractId = getContractAddress('CREDENTIAL_NFT');
        const itemsScVal = xdr.ScVal.scvVec(items.map(batchCredentialInputToScVal));
        const call = callAs(signer, institutionWallet, 'batch_issue_credential', [
            new Address(institutionWallet).toScVal(),
            itemsScVal,
        ]);

        const result = await invokeContractMethod(contractId, call.method, call.args, signer, onProgress);

        const rawRows = Array.isArray(result.returnValue) ? result.returnValue : [];
        const results = rawRows.map((row, index) => normalizeBatchIssueRow(row, index));

        debugLog(
            `Credential batch issued on Stellar Network. ${results.filter((r) => r.success).length}/${results.length} succeeded.`,
        );
        debugLog(`Transaction: ${result.transactionHash}`);

        return { transactionHash: result.transactionHash, results };
    });
}

export async function revokeCredentialOnStellar(
    tokenId: string,
    signer: StellarSigner,
    institutionWallet: string,
    onProgress?: ContractProgressCallback,
): Promise<string> {
    return executeLedgerOperation(
        'revoke_credential',
        [normalizeTokenId(tokenId)],
        signer,
        async () => {
            debugLog('Revoking credential on Stellar Network...');
            const contractId = getContractAddress('CREDENTIAL_NFT');
            const validatedTokenId = normalizeTokenId(tokenId);

            const call = callAs(signer, institutionWallet, 'revoke_credential', [
                nativeToScVal(Number(validatedTokenId), { type: 'u64' }),
                new Address(institutionWallet).toScVal(),
            ]);

            const result = await invokeContractMethod(contractId, call.method, call.args, signer, onProgress);
            debugLog(`Credential revoked on Stellar Network. Tx: ${result.transactionHash}`);
            return result.transactionHash;
        },
    );
}
export async function generateCredentialHash(metadata: unknown): Promise<string> {
    return generateCanonicalCredentialHash(metadata);
}

export function isValidStellarAddress(address: string): boolean {
    return StrKey.isValidEd25519PublicKey(address);
}

export function isValidAddress(address: string): boolean {
    return isValidStellarAddress(address);
}

export function formatStellarAddress(address: string, length = 8): string {
    if (!address || address.length < 2 * length) return address;
    return `${address.substring(0, length)}...${address.substring(address.length - length)}`;
}
