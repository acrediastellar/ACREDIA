import { hash, Keypair, StrKey } from '@stellar/stellar-sdk';

/** SEP-53 prefix, which keeps a signed message from ever being a valid transaction. */
const SEP53_PREFIX = 'Stellar Signed Message:\n';

/** What a SEP-53 wallet (Freighter and others) signs for a text message. */
function sep53Digest(message: string) {
    return hash(Buffer.from(SEP53_PREFIX + message, 'utf8'));
}

/**
 * Server-side proof of Stellar wallet ownership (Issue #243).
 *
 * Every check that matters happens here on the server: a client can present a
 * signature, but it can never assert that the signature is valid.
 */

/** How long a challenge stays usable. Short, because it only has to survive one wallet prompt. */
export const WALLET_CHALLENGE_TTL_SECONDS = 5 * 60;

/**
 * What an institution signs to link its wallet.
 *
 * The wallet address is embedded in the signed text, not merely checked
 * alongside it, so a signature captured for one wallet cannot be replayed as
 * proof for another. The purpose line is there so the signer can read in their
 * wallet exactly what they are agreeing to.
 */
export function buildInstitutionWalletMessage(walletAddress: string, nonce: string): string {
    return [
        'Acredia — link institution wallet',
        '',
        'Signing this message proves your institution controls this wallet, so',
        'it can issue credentials with it. It authorizes no payment and no transfer.',
        '',
        `Wallet: ${walletAddress}`,
        `Challenge: ${nonce}`,
    ].join('\n');
}

/**
 * What a member of staff signs to link their own wallet. It says that the
 * wallet becomes public, because that cannot be undone.
 */
export function buildStaffWalletMessage(walletAddress: string, email: string, nonce: string): string {
    return [
        'Acredia — link staff wallet',
        '',
        'Signing this message proves this wallet is yours. Once an owner adds',
        'it, you can issue credentials for your institution with it, and the',
        'public blockchain will show this address next to them permanently.',
        'It authorizes no payment and no transfer.',
        '',
        `Account: ${email}`,
        `Wallet: ${walletAddress}`,
        `Challenge: ${nonce}`,
    ].join('\n');
}

/**
 * What a student signs to link their own wallet. It names their account, so a
 * student asked to sign for someone else's account can see that.
 */
export function buildStudentWalletMessage(walletAddress: string, email: string, nonce: string): string {
    return [
        'Acredia — link student wallet',
        '',
        'Signing this message proves this wallet is yours. New credentials will',
        'name it as the holder. It authorizes no payment and no transfer.',
        '',
        `Account: ${email}`,
        `Wallet: ${walletAddress}`,
        `Challenge: ${nonce}`,
    ].join('\n');
}

/**
 * Verifies a signature over a message above against a Stellar address.
 *
 * Checks the SEP-53 format first, which is what Freighter signs, then the plain
 * message bytes, which wallets that predate the standard sign. Both cover the
 * same text, with its wallet address and single-use challenge.
 *
 * Accepts the signature as base64; {@link normalizeSignedMessage} is what
 * every wallet's response is funnelled through to get there. Any malformed input —
 * a bad address, undecodable base64, a wrong-length signature — is a failed
 * verification, never a thrown error, so a caller cannot distinguish "invalid
 * signature" from "malformed request" by watching for exceptions.
 */
export function verifyWalletSignature(
    walletAddress: string,
    message: string,
    signatureBase64: string,
): boolean {
    if (!walletAddress || !message || !signatureBase64) {
        return false;
    }

    if (!StrKey.isValidEd25519PublicKey(walletAddress)) {
        return false;
    }

    let signature: Buffer;
    try {
        signature = Buffer.from(signatureBase64, 'base64');
    } catch {
        return false;
    }

    // Ed25519 signatures are exactly 64 bytes. Buffer.from silently ignores
    // invalid base64 characters, so this length check is what actually
    // rejects garbage input.
    if (signature.length !== 64) {
        return false;
    }

    try {
        const keypair = Keypair.fromPublicKey(walletAddress);
        return (
            keypair.verify(sep53Digest(message), signature) ||
            keypair.verify(Buffer.from(message, 'utf8'), signature)
        );
    } catch {
        return false;
    }
}

/** An Ed25519 signature is 64 bytes — 128 characters of hex. */
const HEX_SIGNATURE_PATTERN = /^[0-9a-f]{128}$/i;

/**
 * Normalises whatever a wallet returns from `signMessage` into base64.
 *
 * Wallets disagree about the encoding, and the disagreement is silent: every
 * shape below is a plausible-looking string, so getting it wrong produces a
 * failed *verification* rather than a parse error, which reads to the user
 * as "your wallet is wrong" (ACREDIA-STELLAR#272).
 *
 *  - base64 string — Freighter v4, xBull, Lobstr, Hana and most others
 *  - `Uint8Array`/Buffer — Freighter v3
 *  - lowercase hex — Bitget, whose module returns `signatureHex`
 *
 * Hex is detected by shape rather than by asking which wallet signed: the
 * caller should not have to care, and a 128-character hex string is not a
 * valid base64 encoding of a 64-byte signature, so the two cannot collide.
 */
export function normalizeSignedMessage(signed: string | Uint8Array | null): string | null {
    if (!signed) return null;

    if (typeof signed === 'string') {
        if (HEX_SIGNATURE_PATTERN.test(signed)) {
            return Buffer.from(signed, 'hex').toString('base64');
        }
        return signed;
    }

    return Buffer.from(signed).toString('base64');
}
