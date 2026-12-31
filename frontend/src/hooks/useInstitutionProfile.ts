'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { captureException, debugLog, debugWarn } from '@/lib/debug';
import { supabase } from '@/lib/supabase';
import { api } from '@/lib/client/apiClient';
import { useStellarAccount } from '@/contexts/StellarContext';
import { useAuth } from '@/contexts/AuthContext';
import { normalizeMemberRole, resolveInstitutionForUser, type MemberRole } from '@/lib/institutionMembership';
import { proveWallet, walletProofRefusal } from '@/lib/client/walletProof';
import { getStaffWallets } from '@/lib/contracts';

/** Proves control of the wallet by signing a server challenge, then links it. */
async function linkInstitutionWallet(address: string, replace = false) {
    const proof = await proveWallet('/api/institution/link-wallet/challenge', address);
    return api.post<{ success: true; walletAddress?: string | null; changed?: boolean }>(
        '/api/institution/link-wallet',
        { walletAddress: address, ...proof, ...(replace && { replace }) },
    );
}

function reportLinkError(error: unknown, context: string, fallback: string) {
    const refusal = walletProofRefusal(error);
    if (!refusal) captureException(error, { context });
    toast.error(refusal ?? fallback);
}

/** What the connected wallet may do, when it is not the institution's main wallet. */
export type StaffAccess =
    /** It is the main wallet, or no wallet is connected or linked. */
    | 'not-needed'
    | 'checking'
    | 'allowed'
    | 'not-allowed'
    /** The deployed contract knows only the main wallet. */
    | 'unsupported'
    | 'unreachable';

export interface InstitutionProfile {
    /** Empty until the institution row has been loaded or created. */
    institutionId: string;
    /** The institution's own name, never the signed-in member's: it is written into every credential. */
    institutionName: string;
    /**
     * The institution's main wallet, which every credential names as its
     * issuer. The connected wallet signs, and may be a staff wallet instead.
     */
    institutionWallet: string;
    /** The signed-in member's role. */
    role: MemberRole;
    /** KYB status: `pending` | `verified` | `rejected` | `suspended`. */
    status: string;
    /** Wallet address persisted on the institution row. */
    linkedWalletAddress: string | null;
    /** Currently connected wallet address, or `null`. */
    address: string | null;
    loading: boolean;
    linkingWallet: boolean;
    /** The connected wallet cannot issue for the institution. */
    walletMismatch: boolean;
    staffAccess: StaffAccess;
    /**
     * Makes the connected wallet the institution's own. Issuing stops until
     * Acredia authorizes it, so call this only after the user confirms.
     */
    replaceWallet: () => Promise<void>;
    /**
     * True when the signed-in user has an institution role but no institution
     * record. Since Issue #239 this is a provisioning error to surface, not a
     * cue to create one.
     */
    unlinked: boolean;
}

/**
 * Loads the signed-in user's institution row, and links the connected wallet
 * to it if it has none yet. A different wallet never replaces a linked one
 * here; see `replaceWallet`.
 *
 * Never creates the row: institutions are provisioned by an Acredia admin
 * (Issue #239), so a user with no institution is reported through `unlinked`
 * rather than silently given one.
 *
 * This used to live inline in `/dashboard`; every institution console route
 * needs it now that the tabs became real pages.
 */
export function useInstitutionProfile(): InstitutionProfile {
    const { user, userRole } = useAuth();
    const { address } = useStellarAccount();

    const [institutionId, setInstitutionId] = useState('');
    const [institutionName, setInstitutionName] = useState('Institution');
    const [institutionWalletAddress, setInstitutionWalletAddress] = useState<string | null>(null);
    const [institutionStatus, setInstitutionStatus] = useState<string>('pending');
    const [loadingInstitution, setLoadingInstitution] = useState(true);
    const [unlinked, setUnlinked] = useState(false);
    const [linkingInstitutionWallet, setLinkingInstitutionWallet] = useState(false);
    const [role, setRole] = useState<MemberRole>('viewer');
    const [staffCheck, setStaffCheck] = useState<{ wallet: string; result: StaffAccess } | null>(null);
    const walletLinkInFlight = useRef<string | null>(null);

    useEffect(() => {
        const fetchInstitutionId = async () => {
            setUnlinked(false);

            if (!user || userRole !== 'institution') {
                setInstitutionId('');
                setInstitutionWalletAddress(null);
                setInstitutionStatus('pending');
                // A still-resolving role is not a final answer — keep the
                // loading state so callers do not flash an error card.
                setLoadingInstitution(userRole === 'loading');
                return;
            }

            try {
                const membership = await resolveInstitutionForUser(supabase, user.id);
                const institutionId = membership?.institutionId;
                setRole(normalizeMemberRole(membership?.role));

                const { data, error } = institutionId
                    ? await supabase
                          .from('institutions')
                          .select('id, name, wallet_address, status')
                          .eq('id', institutionId)
                          .maybeSingle()
                    : { data: null, error: null };

                if (error) {
                    captureException(error, { context: 'fetchInstitutionId' });
                    toast.error('Failed to load institution data');
                    return;
                }

                if (data) {
                    setInstitutionId(data.id);
                    setInstitutionName(data.name || 'Institution');
                    setInstitutionWalletAddress(data.wallet_address ?? null);
                    setInstitutionStatus(data.status || 'pending');
                    debugLog('Institution profile loaded for dashboard.');
                    return;
                }

                // A missing institution is an error state, never a silent
                // create (Issue #239). Accounts are provisioned by an admin, so
                // an unlinked one means the provisioning is incomplete — not
                // that we should invent a record named after an email.
                debugWarn('No institution is linked to this account.');
                setUnlinked(true);
            } catch (error) {
                captureException(error, { context: 'fetchInstitutionId_catch' });
                toast.error('An unexpected error occurred');
            } finally {
                setLoadingInstitution(false);
            }
        };

        fetchInstitutionId();
    }, [user, userRole]);

    useEffect(() => {
        const linkConnectedWallet = async () => {
            if (!user?.id || userRole !== 'institution' || !institutionId || !address) {
                return;
            }

            if (institutionWalletAddress) {
                return;
            }

            if (walletLinkInFlight.current === address) {
                return;
            }

            walletLinkInFlight.current = address;
            setLinkingInstitutionWallet(true);

            try {
                const payload = await linkInstitutionWallet(address);

                // Always sync local state with the persisted wallet address so
                // the mismatch guard does not keep re-triggering on re-renders,
                // regardless of whether the DB row actually changed.
                setInstitutionWalletAddress(payload.walletAddress ?? address);
                debugLog('Connected wallet linked to institution profile.');
                if (payload.changed) {
                    toast.success('Institution wallet linked');
                }
            } catch (error) {
                reportLinkError(error, 'linkConnectedWallet', 'Failed to link connected wallet to your institution');
            } finally {
                // Always clear the in-flight guard so a failed or interrupted
                // attempt never permanently blocks future link attempts
                // (e.g. after React StrictMode double-invocation or a transient error).
                walletLinkInFlight.current = null;
                setLinkingInstitutionWallet(false);
            }
        };

        linkConnectedWallet();
    }, [address, institutionId, institutionWalletAddress, user?.id, userRole]);

    const otherWallet =
        address && institutionWalletAddress && address !== institutionWalletAddress ? address : null;

    // The contract, not Acredia's database, says whether it is a staff wallet.
    useEffect(() => {
        if (!otherWallet || !institutionWalletAddress) return;
        let current = true;
        const settle = (result: StaffAccess) => {
            if (current) setStaffCheck({ wallet: otherWallet, result });
        };
        setStaffCheck(null);
        getStaffWallets(institutionWalletAddress).then(
            (wallets) =>
                settle(
                    wallets === 'unsupported'
                        ? 'unsupported'
                        : wallets.includes(otherWallet)
                          ? 'allowed'
                          : 'not-allowed',
                ),
            (error) => {
                captureException(error, { context: 'checkStaffWallet' });
                settle('unreachable');
            },
        );
        return () => {
            current = false;
        };
    }, [otherWallet, institutionWalletAddress]);

    const staffAccess: StaffAccess = !otherWallet
        ? 'not-needed'
        : staffCheck?.wallet === otherWallet
          ? staffCheck.result
          : 'checking';

    const replaceWallet = async () => {
        if (!address) return;
        setLinkingInstitutionWallet(true);
        try {
            const payload = await linkInstitutionWallet(address, true);
            setInstitutionWalletAddress(payload.walletAddress ?? address);
            if (payload.changed) {
                setInstitutionStatus('pending');
                toast.success('Institution wallet changed. Acredia must authorize it before you can issue.');
            }
        } catch (error) {
            reportLinkError(error, 'replaceInstitutionWallet', 'Failed to change your institution wallet');
        } finally {
            setLinkingInstitutionWallet(false);
        }
    };

    return {
        institutionId,
        institutionName,
        institutionWallet: institutionWalletAddress || address || '',
        role,
        status: institutionStatus,
        linkedWalletAddress: institutionWalletAddress,
        address,
        loading: loadingInstitution,
        linkingWallet: linkingInstitutionWallet,
        walletMismatch: !['not-needed', 'checking', 'allowed'].includes(staffAccess),
        staffAccess,
        replaceWallet,
        unlinked,
    };
}
