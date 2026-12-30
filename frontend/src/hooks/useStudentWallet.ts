'use client';

import { useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { captureException } from '@/lib/debug';
import { supabase } from '@/lib/supabase';

export type StudentWallet =
    | { status: 'loading' | 'unavailable' }
    /** `address` is null while no institution has recorded a wallet. */
    | { status: 'ready'; address: string | null };

/**
 * The wallet the signed-in student's credentials are issued to, as recorded by
 * their institution. Not the wallet they have connected.
 */
export function useStudentWallet(): StudentWallet {
    const { user } = useAuth();
    const userId = user?.id;
    const [wallet, setWallet] = useState<StudentWallet>({ status: 'loading' });

    useEffect(() => {
        if (!userId) return;
        let current = true;
        void (async () => {
            try {
                const { data, error } = await supabase
                    .from('students')
                    .select('wallet_address')
                    .eq('auth_user_id', userId)
                    .not('wallet_address', 'is', null)
                    .limit(1);
                if (error) throw error;
                if (current) setWallet({ status: 'ready', address: data?.[0]?.wallet_address ?? null });
            } catch (error) {
                captureException(error, { context: 'useStudentWallet' });
                if (current) setWallet({ status: 'unavailable' });
            }
        })();
        return () => {
            current = false;
        };
    }, [userId]);

    return wallet;
}
