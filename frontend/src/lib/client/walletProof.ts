import { WalletCapabilityError, WalletUserRejectedError, walletAdapter } from '@/lib/wallet';
import { normalizeSignedMessage } from '@/lib/walletOwnership';
import { activeNetwork } from '@/lib/stellar';
import { api } from './apiClient';

/** Has the connected wallet sign a single-use message from the server, to prove it is theirs. */
export async function proveWallet(challengePath: string, address: string) {
    const { nonce, message } = await api.post<{ nonce: string; message: string }>(challengePath, {
        walletAddress: address,
    });
    const signature = normalizeSignedMessage(
        await walletAdapter.signMessage(message, {
            address,
            networkPassphrase: activeNetwork.networkPassphrase,
        }),
    );
    return { nonce, signature };
}

/** What to tell someone whose wallet did not sign, or null for any other error. */
export function walletProofRefusal(error: unknown): string | null {
    if (error instanceof WalletUserRejectedError) {
        return 'You need to sign the message to link this wallet.';
    }
    if (error instanceof WalletCapabilityError) {
        return `${error.walletName} cannot sign messages, which is how you prove the wallet is yours. Use Freighter, xBull, Lobstr or Hana.`;
    }
    return null;
}
