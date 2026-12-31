'use client';

import Link from 'next/link';
import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';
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
import { useStaffWallets } from '@/hooks/useStaffWallets';
import type { InstitutionProfile } from '@/hooks/useInstitutionProfile';
import { api, ApiError } from '@/lib/client/apiClient';
import { proveWallet, walletProofRefusal } from '@/lib/client/walletProof';
import { captureException } from '@/lib/debug';

/** Shown while the connected wallet cannot issue for the institution. */
export function WalletMismatchCard({ profile }: { profile: InstitutionProfile }) {
    if (!profile.institutionId || !profile.walletMismatch || !profile.address) return null;

    // Keyed by wallet, so nothing said about one wallet stays up for the next.
    return profile.staffAccess === 'not-allowed' && profile.role !== 'viewer' ? (
        <LinkStaffWalletCard key={profile.address} profile={profile} address={profile.address} />
    ) : (
        <OtherWalletCard profile={profile} />
    );
}

function Notice({
    title,
    children,
    actions,
}: {
    title: string;
    children: React.ReactNode;
    actions?: React.ReactNode;
}) {
    return (
        <Card className="border-warning/25 bg-warning/8 p-6" role="alert">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex min-w-0 gap-3">
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
                    <div className="min-w-0">
                        <h2 className="text-sm font-bold text-foreground">{title}</h2>
                        {children}
                    </div>
                </div>
                {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
            </div>
        </Card>
    );
}

function OtherWalletCard({ profile }: { profile: InstitutionProfile }) {
    if (profile.staffAccess === 'unreachable') {
        return (
            <Notice title="We could not check this wallet">
                <p className="mt-1 text-sm text-muted-foreground">
                    It is not your institution&apos;s main wallet, and the Stellar network did not answer when we
                    asked whether it may issue. Reload the page in a moment.
                </p>
            </Notice>
        );
    }

    return (
        <Notice
            title="This is not your institution&apos;s wallet"
            // A viewer may not change it, and the server refuses them.
            actions={profile.role !== 'viewer' && <ChangeInstitutionWallet profile={profile} />}
        >
            <p className="mt-1 text-sm text-muted-foreground">
                You can&apos;t issue or revoke with it. Connect this wallet instead:
            </p>
            <p className="mt-1 break-all font-mono text-xs text-foreground">{profile.linkedWalletAddress}</p>
        </Notice>
    );
}

/** For staff whose own wallet is not on the contract yet (docs/decisions/0015). */
function LinkStaffWalletCard({ profile, address }: { profile: InstitutionProfile; address: string }) {
    const { wallets, refresh } = useStaffWallets(profile.linkedWalletAddress);
    const [confirming, setConfirming] = useState(false);
    const [busy, setBusy] = useState(false);
    const isOwner = profile.role === 'owner';

    if (wallets.status === 'loading') return null;
    const linked =
        wallets.status === 'ready' &&
        wallets.entries.some((entry) => entry.address === address && entry.person?.isYou);

    const link = async () => {
        setBusy(true);
        try {
            const proof = await proveWallet('/api/institution/staff-wallets/challenge', address);
            await api.post('/api/institution/staff-wallets', { walletAddress: address, ...proof });
            await refresh();
            setConfirming(false);
            toast.success('Wallet linked');
        } catch (error) {
            const refusal =
                walletProofRefusal(error) ??
                (error instanceof ApiError && error.status < 500 ? error.message : null);
            if (!refusal) captureException(error, { context: 'linkStaffWallet' });
            toast.error(refusal ?? 'We could not link your wallet. Try again.');
        } finally {
            setBusy(false);
        }
    };

    if (linked) {
        return (
            <Notice
                title="Your wallet is waiting to be added"
                actions={
                    isOwner && (
                        <Button asChild size="sm">
                            <Link href="/dashboard/team">Open Team</Link>
                        </Button>
                    )
                }
            >
                <p className="mt-1 text-sm text-muted-foreground">
                    {isOwner
                        ? 'Connect your institution’s main wallet and add this one on the Team page. You can issue with it right after.'
                        : 'An owner has to add it on the Team page. You can issue with it right after.'}
                </p>
                <p className="mt-1 break-all font-mono text-xs text-foreground">{address}</p>
            </Notice>
        );
    }

    return (
        <Notice
            title="This wallet cannot issue for your institution yet"
            actions={
                <>
                    <Button size="sm" onClick={() => setConfirming(true)}>
                        Link as my wallet
                    </Button>
                    {isOwner && <ChangeInstitutionWallet profile={profile} />}
                </>
            }
        >
            <p className="mt-1 text-sm text-muted-foreground">
                If it is your own, link it and ask an owner to add it. You then issue with it, without sharing
                your institution&apos;s main wallet.
            </p>

            <Dialog open={confirming} onOpenChange={(open) => !busy && setConfirming(open)}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Link this wallet as yours?</DialogTitle>
                        <DialogDescription>
                            The public blockchain will show its address next to every credential you issue or
                            revoke with it, permanently. Your team sees your name with it. Use a wallet you keep
                            for work, not one with your own money.
                        </DialogDescription>
                    </DialogHeader>
                    <p className="break-all font-mono text-xs text-foreground">{address}</p>
                    <p className="text-sm text-muted-foreground">
                        It needs a few XLM to pay Stellar&apos;s fees.
                    </p>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setConfirming(false)} disabled={busy}>
                            Cancel
                        </Button>
                        <Button onClick={() => void link()} disabled={busy}>
                            {busy ? 'Waiting for your wallet…' : 'Sign and link'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </Notice>
    );
}

function ChangeInstitutionWallet({ profile }: { profile: InstitutionProfile }) {
    const [confirming, setConfirming] = useState(false);
    return (
        <>
            <Button variant="outline" size="sm" onClick={() => setConfirming(true)}>
                Change institution wallet
            </Button>

            <Dialog open={confirming} onOpenChange={setConfirming}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Change your institution&apos;s wallet?</DialogTitle>
                        <DialogDescription>
                            Your institution will lose its verified status and cannot issue credentials until
                            Acredia authorizes the new wallet. Credentials you already issued stay valid, but the
                            new wallet cannot revoke them: only the old wallet or Acredia can.
                            {profile.staffAccess === 'not-allowed' &&
                                ' Your staff wallets belong to the old wallet and have to be added again.'}
                        </DialogDescription>
                    </DialogHeader>
                    <p className="break-all font-mono text-xs text-foreground">{profile.address}</p>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setConfirming(false)}>
                            Keep current wallet
                        </Button>
                        <Button
                            disabled={profile.linkingWallet}
                            onClick={async () => {
                                await profile.replaceWallet();
                                setConfirming(false);
                            }}
                        >
                            Change wallet
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    );
}
