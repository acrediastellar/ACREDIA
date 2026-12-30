'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { api, ApiError } from '@/lib/client/apiClient';
import { captureException } from '@/lib/debug';
import { activeNetwork } from '@/lib/stellar';
import { supabase } from '@/lib/supabase';
import { walletAdapter, WalletCapabilityError, WalletUserRejectedError } from '@/lib/wallet';
import { normalizeSignedMessage } from '@/lib/walletOwnership';

export type StudentWallet =
    | { status: 'loading' | 'unavailable' }
    /** `address` is null while no wallet is linked, which is fine: it is optional. */
    | { status: 'ready'; address: string | null };

/** The wallet the signed-in student linked. Not the one they have connected. */
export function useStudentWallet() {
    const { user } = useAuth();
    const userId = user?.id;
    const [wallet, setWallet] = useState<StudentWallet>({ status: 'loading' });
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (!userId) return;
        let current = true;
        void (async () => {
            try {
                const { data, error } = await supabase
                    .from('student_wallets')
                    .select('wallet_address')
                    .eq('auth_user_id', userId)
                    .maybeSingle();
                if (error) throw error;
                if (current) setWallet({ status: 'ready', address: data?.wallet_address ?? null });
            } catch (error) {
                captureException(error, { context: 'useStudentWallet' });
                if (current) setWallet({ status: 'unavailable' });
            }
        })();
        return () => {
            current = false;
        };
    }, [userId]);

    /** Runs one change at a time and tells the student how it went. */
    const change = async (action: () => Promise<string | null>, success: string, fallback: string) => {
        setBusy(true);
        try {
            setWallet({ status: 'ready', address: await action() });
            toast.success(success);
        } catch (error) {
            if (error instanceof WalletUserRejectedError) {
                toast.error('You need to sign the message to link this wallet.');
            } else if (error instanceof WalletCapabilityError) {
                toast.error(
                    `${error.walletName} cannot sign messages, which is how you prove the wallet is yours. Use Freighter, xBull, Lobstr or Hana.`,
                );
            } else if (error instanceof ApiError && error.status < 500) {
                toast.error(error.message);
            } else {
                captureException(error, { context: 'useStudentWallet.change' });
                toast.error(fallback);
            }
        } finally {
            setBusy(false);
        }
    };

    /** Proves control of the wallet by signing a server challenge, then links it. */
    const link = (address: string) =>
        change(
            async () => {
                const { nonce, message } = await api.post<{ nonce: string; message: string }>(
                    '/api/student/wallet/challenge',
                    { walletAddress: address },
                );
                const signature = normalizeSignedMessage(
                    await walletAdapter.signMessage(message, {
                        address,
                        networkPassphrase: activeNetwork.networkPassphrase,
                    }),
                );
                await api.post('/api/student/wallet', { walletAddress: address, nonce, signature });
                return address;
            },
            'Wallet linked',
            'We could not link your wallet. Try again.',
        );

    const unlink = () =>
        change(
            async () => {
                await api.delete('/api/student/wallet');
                return null;
            },
            'Wallet unlinked',
            'We could not unlink your wallet. Try again.',
        );

    return { wallet, busy, link, unlink };
}
