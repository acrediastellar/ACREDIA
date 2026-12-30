'use client';

import { Loader2 } from 'lucide-react';
import { ConsolePage } from '@/components/console/ConsoleShell';
import { Button } from '@/components/ui/button';
import { ConnectWallet } from '@/components/ui/ConnectWallet';
import { Card } from '@/components/ui/card';
import { useStellarAccount } from '@/contexts/StellarContext';
import { ProtectedRoute } from '@/contexts/AuthContext';
import { useStudentWallet } from '@/hooks/useStudentWallet';

/** Wallet section of the student console — /dashboard/wallet. */
function StudentWalletContent() {
    const { address: connected } = useStellarAccount();
    const { wallet, busy, link, unlink } = useStudentWallet();
    const linked = wallet.status === 'ready' ? wallet.address : null;
    const canLink = wallet.status === 'ready' && connected !== null && connected !== linked;

    return (
        <ConsolePage title="Wallet" subtitle="Optional: add your own Stellar wallet to new credentials">
            <div className="space-y-6">
                <Card className="gap-0 p-6">
                    <h2 className="text-base font-semibold text-foreground">You don&apos;t need a wallet</h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                        You can receive, see and share your credentials without one. If you already use a Stellar
                        wallet, you can link it. New credentials then name it as the holder on the public
                        blockchain, and you can prove they are yours by signing with it.
                    </p>
                </Card>

                <Card className="gap-0 p-6">
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0">
                            <h2 className="text-base font-semibold text-foreground">Linked wallet</h2>
                            {linked ? (
                                <>
                                    <p className="mt-2 break-all font-mono text-xs text-foreground">{linked}</p>
                                    <p className="mt-2 text-sm text-muted-foreground">
                                        New credentials will name this wallet. Changing or unlinking it does not
                                        change credentials you already have.
                                    </p>
                                </>
                            ) : (
                                <p className="mt-1 text-sm text-muted-foreground">
                                    {wallet.status === 'loading' && 'Loading…'}
                                    {wallet.status === 'unavailable' &&
                                        'We could not load your wallet. Reload the page to try again.'}
                                    {wallet.status === 'ready' && 'None. Your credentials work without one.'}
                                </p>
                            )}
                        </div>
                        {linked && (
                            <Button variant="outline" onClick={unlink} disabled={busy} className="shrink-0">
                                Unlink
                            </Button>
                        )}
                    </div>
                </Card>

                <Card className="gap-0 p-6">
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0">
                            <h2 className="text-base font-semibold text-foreground">
                                {linked ? 'Use a different wallet' : 'Link a wallet'}
                            </h2>
                            <p className="mt-1 text-sm text-muted-foreground">
                                Connect your wallet, then sign a message to show it is yours. This is free and moves
                                no funds. Acredia never has access to your keys.
                            </p>
                        </div>
                        <div className="shrink-0">
                            <ConnectWallet />
                        </div>
                    </div>
                    {connected !== null && connected === linked && (
                        <p className="mt-4 border-t border-border pt-4 text-sm text-muted-foreground">
                            The wallet you connected is the one you linked.
                        </p>
                    )}
                    {canLink && (
                        <div className="mt-4 space-y-3 border-t border-border pt-4">
                            <p className="break-all font-mono text-xs text-foreground">{connected}</p>
                            <p className="text-sm text-muted-foreground">
                                Anyone can look up this address on Stellar and see its balance and payments. Link it only
                                if you are happy for it to be connected with your credentials.
                            </p>
                            <Button onClick={() => link(connected)} disabled={busy}>
                                {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                {linked ? 'Sign and switch to this wallet' : 'Sign and link this wallet'}
                            </Button>
                        </div>
                    )}
                </Card>
            </div>
        </ConsolePage>
    );
}

export default function StudentWalletPage() {
    return (
        <ProtectedRoute allowedRoles={['student']}>
            <StudentWalletContent />
        </ProtectedRoute>
    );
}
