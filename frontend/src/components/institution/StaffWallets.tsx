'use client';

import { useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { ownerActionError } from '@/components/admin/OwnerActionDialog';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { useStellarAccount } from '@/contexts/StellarContext';
import type { InstitutionProfile } from '@/hooks/useInstitutionProfile';
import type { StaffWalletEntry, StaffWallets as StaffWalletsState } from '@/hooks/useStaffWallets';
import { api } from '@/lib/client/apiClient';
import { CONTRACT_MAX_STAFF_WALLETS, setStaffWallet, type ContractProgressStage } from '@/lib/contracts';
import { captureException } from '@/lib/debug';
import { getExplorerTxUrl } from '@/lib/stellar';
import { WalletUserRejectedError } from '@/lib/wallet/types';

const STAGES: Record<ContractProgressStage, string> = {
    simulating: 'Checking…',
    'awaiting-signature': 'Approve it in your wallet…',
    submitting: 'Sending to Stellar…',
    confirming: 'Waiting for Stellar…',
};

type Change = { entry: StaffWalletEntry; kind: 'add' | 'remove' | 'unlink' };

function displayName(entry: StaffWalletEntry): string {
    return entry.person?.name ?? entry.person?.email ?? 'Unknown wallet';
}

/** Why a wallet that can issue probably should not, or null when all is well. */
function warningFor({ canIssue, person }: StaffWalletEntry): string | null {
    if (!canIssue || person?.mayIssue) return null;
    if (!person) return 'We don’t know whose wallet this is. Remove it unless you do.';
    return person.memberId
        ? 'Their role is read-only, but this wallet can still issue. Remove it.'
        : 'They are no longer on your team, but this wallet can still issue. Remove it.';
}

/** Who can issue with their own wallet (docs/decisions/0015). */
export function StaffWallets({
    profile,
    canManage,
    wallets,
    refresh,
}: {
    profile: InstitutionProfile;
    canManage: boolean;
    wallets: StaffWalletsState;
    refresh: () => Promise<void>;
}) {
    const { signer } = useStellarAccount();
    const [change, setChange] = useState<Change | null>(null);
    const [stage, setStage] = useState<ContractProgressStage | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    // Nothing to offer on a contract that knows only the main wallet.
    if (wallets.status === 'unsupported' || wallets.status === 'loading') return null;

    if (wallets.status === 'unavailable') {
        return (
            <Card className="p-5">
                <h2 className="text-base font-semibold text-foreground">Staff wallets</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                    We could not load them from the Stellar network.
                </p>
                <Button variant="outline" size="sm" className="mt-4" onClick={() => void refresh()}>
                    Try again
                </Button>
            </Card>
        );
    }

    const { entries } = wallets;
    const active = entries.filter((entry) => entry.canIssue).length;
    const mainConnected = Boolean(signer && signer.address === profile.linkedWalletAddress);

    const open = (next: Change) => {
        setError('');
        setStage(null);
        setChange(next);
    };

    const confirm = async () => {
        if (!change) return;
        const { entry, kind } = change;
        setError('');
        setBusy(true);
        try {
            if (kind === 'unlink') {
                await api.delete('/api/institution/staff-wallets', { walletAddress: entry.address });
                toast.success('Wallet unlinked');
            } else {
                if (!signer) return;
                const hash = await setStaffWallet(signer, entry.address, kind === 'add', setStage);
                toast.success(
                    kind === 'add' ? 'This wallet can now issue.' : 'This wallet can no longer issue.',
                    {
                        action: {
                            label: 'View transaction',
                            onClick: () => window.open(getExplorerTxUrl(hash), '_blank', 'noopener'),
                        },
                    },
                );
            }
            setChange(null);
            await refresh();
        } catch (err) {
            if (!(err instanceof WalletUserRejectedError)) {
                captureException(err, { context: `staffWallet.${kind}` });
            }
            setError(ownerActionError(err));
        } finally {
            setBusy(false);
            setStage(null);
        }
    };

    return (
        <Card className="overflow-hidden">
            <div className="border-b border-border px-5 py-4">
                <h2 className="text-base font-semibold text-foreground">Staff wallets</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                    Each person signs with their own wallet, and the blockchain records whose it was. They can
                    revoke only what they issued. Your institution&apos;s main wallet can revoke everything.
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                    {active} of {CONTRACT_MAX_STAFF_WALLETS} in use
                </p>
                {canManage && entries.length > 0 && !mainConnected && (
                    <p className="mt-3 rounded-lg border border-info/25 bg-info/8 px-3 py-2 text-sm text-foreground">
                        To add or remove one, connect your institution’s main wallet:{' '}
                        <span className="break-all font-mono text-xs">{profile.linkedWalletAddress}</span>
                    </p>
                )}
            </div>

            {entries.length === 0 ? (
                <p className="px-5 py-6 text-sm text-muted-foreground">
                    None yet. A team member connects their own wallet, links it, and it appears here for an owner
                    to add.
                </p>
            ) : (
                <ul className="divide-y divide-border">
                    {entries.map((entry) => {
                        const warning = warningFor(entry);
                        return (
                            <li
                                key={entry.address}
                                className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center lg:justify-between"
                            >
                                <div className="min-w-0">
                                    <p className="flex flex-wrap items-center gap-2 font-semibold text-foreground">
                                        {displayName(entry)}
                                        {entry.person?.isYou && (
                                            <span className="text-xs font-normal text-muted-foreground">(you)</span>
                                        )}
                                        <span
                                            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                                                entry.canIssue
                                                    ? 'border-success/25 bg-success/12 text-success'
                                                    : 'border-info/25 bg-info/8 text-info'
                                            }`}
                                        >
                                            {entry.canIssue ? 'Can issue' : 'Not added'}
                                        </span>
                                    </p>
                                    <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                                        {entry.address}
                                    </p>
                                    {warning && (
                                        <p className="mt-2 flex items-start gap-2 text-sm text-foreground">
                                            <TriangleAlert
                                                className="mt-0.5 h-4 w-4 shrink-0 text-warning"
                                                aria-hidden="true"
                                            />
                                            {warning}
                                        </p>
                                    )}
                                </div>
                                <div className="flex shrink-0 flex-wrap gap-2">
                                    {!entry.canIssue && (canManage || entry.person?.isYou) && (
                                        <Button
                                            size="sm"
                                            variant="ghost"
                                            aria-label={`Unlink ${displayName(entry)}’s wallet`}
                                            onClick={() => open({ entry, kind: 'unlink' })}
                                        >
                                            Unlink
                                        </Button>
                                    )}
                                    {canManage && (
                                        <Button
                                            size="sm"
                                            variant="outline"
                                            className={
                                                entry.canIssue ? 'text-destructive hover:text-destructive' : undefined
                                            }
                                            disabled={!mainConnected}
                                            aria-label={`${entry.canIssue ? 'Remove' : 'Add'} ${displayName(entry)}’s wallet`}
                                            onClick={() => open({ entry, kind: entry.canIssue ? 'remove' : 'add' })}
                                        >
                                            {entry.canIssue ? 'Remove' : 'Add'}
                                        </Button>
                                    )}
                                </div>
                            </li>
                        );
                    })}
                </ul>
            )}

            <Dialog open={change !== null} onOpenChange={(next) => !next && !busy && setChange(null)}>
                <DialogContent>
                    {change && (
                        <>
                            <DialogHeader>
                                <DialogTitle>
                                    {change.kind === 'add'
                                        ? 'Let this wallet issue?'
                                        : change.kind === 'remove'
                                          ? 'Remove this staff wallet?'
                                          : 'Unlink this wallet?'}
                                </DialogTitle>
                                <DialogDescription>
                                    {change.kind === 'add'
                                        ? `${displayName(change.entry)} will issue credentials in your institution’s name with it, and can revoke what they issued. Confirm with them that this is their address.`
                                        : change.kind === 'remove'
                                          ? 'It stops issuing and revoking at once. Credentials it issued stay valid, and your main wallet can still revoke them.'
                                          : 'It will no longer be listed here. It can be linked again later.'}
                                </DialogDescription>
                            </DialogHeader>
                            <p className="break-all font-mono text-xs text-foreground">{change.entry.address}</p>
                            {error && (
                                <p
                                    className="rounded-lg border border-destructive/25 bg-destructive/8 px-4 py-3 text-sm break-words text-destructive"
                                    role="alert"
                                >
                                    {error}
                                </p>
                            )}
                            <DialogFooter>
                                <Button variant="outline" onClick={() => setChange(null)} disabled={busy}>
                                    Cancel
                                </Button>
                                <Button
                                    variant={change.kind === 'add' ? 'default' : 'destructive'}
                                    onClick={() => void confirm()}
                                    disabled={busy}
                                >
                                    {busy
                                        ? stage
                                            ? STAGES[stage]
                                            : 'Working…'
                                        : change.kind === 'add'
                                          ? 'Add wallet'
                                          : change.kind === 'remove'
                                            ? 'Remove wallet'
                                            : 'Unlink wallet'}
                                </Button>
                            </DialogFooter>
                        </>
                    )}
                </DialogContent>
            </Dialog>
        </Card>
    );
}
