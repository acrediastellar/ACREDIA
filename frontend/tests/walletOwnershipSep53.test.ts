import { createHash } from 'node:crypto';
import { Keypair } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { buildClaimMessage, verifyWalletSignature } from '../src/lib/walletOwnership';

/** Signs the way Freighter does: ed25519 over sha256(prefix + message), per SEP-53. */
function freighterSign(keypair: Keypair, message: string): string {
    const digest = createHash('sha256').update(`Stellar Signed Message:\n${message}`, 'utf8').digest();
    return Buffer.from(keypair.sign(digest)).toString('base64');
}

describe('verifyWalletSignature with SEP-53 wallets', () => {
    const keypair = Keypair.random();
    const message = buildClaimMessage(keypair.publicKey(), 'a'.repeat(64));

    it('accepts the format Freighter signs', () => {
        expect(verifyWalletSignature(keypair.publicKey(), message, freighterSign(keypair, message))).toBe(true);
    });

    it('rejects another wallet, and a signature for another challenge', () => {
        const other = buildClaimMessage(keypair.publicKey(), 'b'.repeat(64));
        expect(verifyWalletSignature(keypair.publicKey(), message, freighterSign(Keypair.random(), message))).toBe(false);
        expect(verifyWalletSignature(keypair.publicKey(), message, freighterSign(keypair, other))).toBe(false);
    });
});
