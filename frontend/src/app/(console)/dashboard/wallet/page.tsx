'use client';

import { ConsolePage } from '@/components/console/ConsoleShell';
import { InfoField, WalletStatus } from '@/components/console/ConsoleCards';
import { ConnectWallet } from '@/components/ui/ConnectWallet';
import { Card } from '@/components/ui/card';

import { activeNetwork } from '@/lib/stellar';
import { useStudentWallet } from '@/hooks/useStudentWallet';
import { useStellarAccount } from '@/contexts/StellarContext';
import { ProtectedRoute } from '@/contexts/AuthContext';

/** Wallet section of the student console — /dashboard/wallet. */
function StudentWalletContent() {
    const { address } = useStellarAccount();
    const wallet = useStudentWallet();
    const recorded = wallet.status === 'ready' ? wallet.address : null;

    return (
        <ConsolePage
            title="Wallet"
            subtitle="The Stellar wallet your credentials are issued to"
        >
            <div className="space-y-6">
                <Card className="p-6">
                    <h2 className="text-base font-semibold text-foreground">Your credentials wallet</h2>
                    {recorded ? (
                        <>
                            <p className="mt-1 text-sm text-muted-foreground">
                                Your credentials are issued to this address. To change it, ask your institution.
                            </p>
                            <p className="mt-3 break-all font-mono text-xs text-foreground">{recorded}</p>
                        </>
                    ) : (
                        <p className="mt-1 text-sm text-muted-foreground">
                            {wallet.status === 'loading' && 'Loading…'}
                            {wallet.status === 'unavailable' &&
                                'We could not load your wallet address. Reload the page to try again.'}
                            {wallet.status === 'ready' &&
                                'Your institution has not recorded a wallet for you yet. Send them your Stellar wallet address so they can issue credentials to it.'}
                        </p>
                    )}
                </Card>

                {recorded && address && address !== recorded && (
                    <Card className="border-warning/25 bg-warning/8 p-6" role="alert">
                        <h2 className="text-sm font-bold text-foreground">
                            You connected a different wallet
                        </h2>
                        <p className="mt-1 text-sm text-muted-foreground">
                            Your credentials are not issued to this one. You can still see and share them here.
                            To use the right wallet, switch accounts in your wallet app and connect again.
                        </p>
                    </Card>
                )}

                <Card className="p-6">
                    <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0">
                            <h2 className="text-base font-semibold text-foreground">
                                Connected wallet
                            </h2>
                            <p className="mt-1 text-sm text-muted-foreground">
                                You don&apos;t need to connect a wallet to see or share your credentials. Acredia never has access to your keys or your funds.
                            </p>
                        </div>
                        <div className="shrink-0">
                            <ConnectWallet />
                        </div>
                    </div>

                    <div className="mt-5 grid grid-cols-1 gap-6 border-t border-border pt-5 md:grid-cols-3">
                        <InfoField label="Status">
                            <WalletStatus address={address} />
                        </InfoField>
                        <InfoField label="Network">
                            <span className="capitalize">{activeNetwork.kind}</span>
                        </InfoField>
                        <div className="min-w-0 md:col-span-3">
                            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                                Address
                            </p>
                            <p className="mt-1 break-all font-mono text-xs text-foreground">
                                {address || (
                                    <span className="font-sans text-warning">
                                        Not connected
                                    </span>
                                )}
                            </p>
                        </div>
                    </div>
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
