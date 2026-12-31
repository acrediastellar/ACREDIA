'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/client/apiClient';
import { getStaffWallets } from '@/lib/contracts';
import { captureException } from '@/lib/debug';
import type { StaffWalletView } from '@/lib/staffWallets';

export interface StaffWalletEntry {
    address: string;
    /** From the contract, which alone decides this. */
    canIssue: boolean;
    /** Who proved it is theirs, if anyone. */
    person: StaffWalletView | null;
}

export type StaffWallets =
    | { status: 'loading' }
    | { status: 'unavailable' }
    /** The deployed contract has no staff wallets (docs/decisions/0015). */
    | { status: 'unsupported' }
    | { status: 'ready'; entries: StaffWalletEntry[] };

/** The wallets on the contract, then those waiting to be added. */
export function mergeStaffWallets(onChain: string[], people: StaffWalletView[]): StaffWalletEntry[] {
    const personOf = new Map(people.map((person) => [person.address, person]));
    return [
        ...onChain.map((address) => ({ address, canIssue: true, person: personOf.get(address) ?? null })),
        ...people
            // Someone who left and whose wallet is already off needs nothing more.
            .filter((person) => person.mayIssue && !onChain.includes(person.address))
            .map((person) => ({ address: person.address, canIssue: false, person })),
    ];
}

/** The institution's staff wallets: who may issue, from the contract, and who they are, from Acredia. */
export function useStaffWallets(institutionWallet: string | null) {
    const [wallets, setWallets] = useState<StaffWallets>({ status: 'loading' });
    const latest = useRef(0);

    const refresh = useCallback(async () => {
        const load = ++latest.current;
        const show = (next: StaffWallets) => {
            if (load === latest.current) setWallets(next);
        };
        if (!institutionWallet) return show({ status: 'unsupported' });
        try {
            const onChain = await getStaffWallets(institutionWallet);
            if (onChain === 'unsupported') return show({ status: 'unsupported' });
            const { wallets: people } = await api.get<{ wallets: StaffWalletView[] }>(
                '/api/institution/staff-wallets',
            );
            show({ status: 'ready', entries: mergeStaffWallets(onChain, people) });
        } catch (error) {
            captureException(error, { context: 'useStaffWallets' });
            show({ status: 'unavailable' });
        }
    }, [institutionWallet]);

    useEffect(() => {
        void refresh();
    }, [refresh]);

    return { wallets, refresh };
}
