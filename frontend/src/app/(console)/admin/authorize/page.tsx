'use client';

import { Suspense } from 'react';
import { ShieldAlert } from 'lucide-react';
import { ConsolePage } from '@/components/console/ConsoleShell';
import { ConnectWalletNotice } from '@/components/admin/ConnectWalletNotice';
import { AuthorizeIssuer } from '@/components/institution/AuthorizeIssuer';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useContractOwner } from '@/hooks/useContractOwner';

function AuthorizeContent() {
    const { address, isOwner, isChecking, checkFailed, recheck, contractOwner } = useContractOwner();

    return (
        <ConsolePage
            title="Authorize issuer"
            subtitle="Grant a wallet permission to issue credentials on-chain"
        >
            {!address ? (
                <ConnectWalletNotice message="Only the contract owner wallet can grant issuing rights. Connect it to continue." />
            ) : isChecking ? (
                <Card className="p-6">
                    <Skeleton className="h-5 w-48" />
                    <Skeleton className="mt-4 h-4 w-full max-w-md" />
                </Card>
            ) : checkFailed ? (
                <Card className="items-start gap-4 p-6">
                    <p className="text-sm text-foreground">
                        Could not check this wallet against the contract.
                    </p>
                    <Button variant="outline" size="sm" onClick={recheck}>
                        Check again
                    </Button>
                </Card>
            ) : !isOwner ? (
                <Card className="border-warning/25 bg-warning/8 p-6">
                    <div className="flex items-start gap-3">
                        <ShieldAlert className="mt-0.5 h-6 w-6 shrink-0 text-warning" />
                        <div className="min-w-0">
                            <h3 className="text-sm font-bold text-foreground">
                                This wallet cannot authorize issuers
                            </h3>
                            <p className="mt-1.5 text-sm text-muted-foreground">
                                Only the contract owner can grant issuing rights. Switch to the owner
                                wallet and try again.
                            </p>
                            <p className="mt-3 text-xs text-muted-foreground">
                                Connected:{' '}
                                <span className="break-all font-mono text-foreground">
                                    {address}
                                </span>
                            </p>
                            <p className="mt-1 text-xs text-muted-foreground">
                                Contract owner:{' '}
                                <span className="break-all font-mono text-foreground">
                                    {contractOwner}
                                </span>
                            </p>
                        </div>
                    </div>
                </Card>
            ) : (
                <Suspense>
                    <AuthorizeIssuer />
                </Suspense>
            )}
        </ConsolePage>
    );
}

export default function AdminAuthorizePage() {
    return (
            <AuthorizeContent />
    );
}
