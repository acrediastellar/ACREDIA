'use client';

import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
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
import type { InstitutionProfile } from '@/hooks/useInstitutionProfile';

/** Shown while the connected wallet is not the one the institution issues with. */
export function WalletMismatchCard({ profile }: { profile: InstitutionProfile }) {
    const [confirming, setConfirming] = useState(false);

    if (!profile.institutionId || !profile.walletMismatch) return null;

    return (
        <Card className="border-warning/25 bg-warning/8 p-6" role="alert">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex min-w-0 gap-3">
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
                    <div className="min-w-0">
                        <h2 className="text-sm font-bold text-foreground">
                            This is not your institution&apos;s wallet
                        </h2>
                        <p className="mt-1 text-sm text-muted-foreground">
                            You can&apos;t issue or revoke with it. Connect this wallet instead:
                        </p>
                        <p className="mt-1 break-all font-mono text-xs text-foreground">
                            {profile.linkedWalletAddress}
                        </p>
                    </div>
                </div>
                <Button variant="outline" size="sm" className="shrink-0" onClick={() => setConfirming(true)}>
                    Change institution wallet
                </Button>
            </div>

            <Dialog open={confirming} onOpenChange={setConfirming}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Change your institution&apos;s wallet?</DialogTitle>
                        <DialogDescription>
                            Your institution will lose its verified status and cannot issue credentials until
                            Acredia authorizes the new wallet. Credentials you already issued stay valid, but the
                            new wallet cannot revoke them: only the old wallet or Acredia can.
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
        </Card>
    );
}
