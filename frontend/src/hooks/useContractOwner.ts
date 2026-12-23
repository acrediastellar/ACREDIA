'use client';

import { useCallback, useEffect, useState } from 'react';
import { getContractOwner } from '@/lib/contracts';
import { captureException } from '@/lib/debug';
import { useStellarAccount } from '@/contexts/StellarContext';

interface ContractOwnerState {
    /** The contract's owner address, or '' if it could not be read. */
    contractOwner: string;
    /** True when the connected wallet is the contract owner. */
    isOwner: boolean;
    /** True while the on-chain ownership check is in flight. */
    isChecking: boolean;
    /** True when the contract could not be read: unknown, which is not "not the owner". */
    checkFailed: boolean;
    recheck: () => void;
    /** The currently connected wallet address, if any. */
    address: string | null;
}

/** Waits before each try. One dropped request must not look like a wrong wallet. */
const RETRY_DELAYS_MS = [0, 1_000, 3_000];

/**
 * Resolves whether the connected wallet owns the credential contract.
 *
 * Ownership gates on-chain admin actions (authorizing issuers). It is checked
 * against the contract itself rather than any database field, so a compromised
 * app-level admin account still cannot authorize issuers.
 *
 * The result is silent either way: each screen that needs the owner wallet
 * says so itself. A failed read is retried, then reported as `checkFailed`.
 */
export function useContractOwner(): ContractOwnerState {
    const { address } = useStellarAccount();
    const [contractOwner, setContractOwner] = useState('');
    const [isChecking, setIsChecking] = useState(true);
    const [checkFailed, setCheckFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        let cancelled = false;

        const checkOwnership = async () => {
            setCheckFailed(false);
            setContractOwner('');
            if (!address) {
                setIsChecking(false);
                return;
            }

            setIsChecking(true);
            for (const delay of RETRY_DELAYS_MS) {
                if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
                if (cancelled) return;
                try {
                    // An empty answer means the contract could not be read.
                    const owner = await getContractOwner(address);
                    if (cancelled) return;
                    if (owner) {
                        setContractOwner(owner);
                        setIsChecking(false);
                        return;
                    }
                } catch (error) {
                    captureException(error, { context: 'useContractOwner' });
                }
            }
            if (cancelled) return;
            setCheckFailed(true);
            setIsChecking(false);
        };

        checkOwnership();

        return () => {
            cancelled = true;
        };
    }, [address, attempt]);

    const recheck = useCallback(() => setAttempt((value) => value + 1), []);

    return {
        contractOwner,
        isOwner: Boolean(address && contractOwner) && address === contractOwner,
        isChecking,
        checkFailed,
        recheck,
        address,
    };
}
