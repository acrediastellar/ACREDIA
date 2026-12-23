'use client';

import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ConnectWallet } from '@/components/ui/ConnectWallet';
import { useStellarAccount } from '@/contexts/StellarContext';
import { useContractOwner } from '@/hooks/useContractOwner';
import { captureException } from '@/lib/debug';
import { activeNetwork } from '@/lib/stellar';
import type { StellarSigner } from '@/lib/stellarSigner';
import {
    WALLET_MESSAGES,
    WalletNetworkMismatchError,
    WalletUserRejectedError,
} from '@/lib/wallet/types';

const MIN_REASON_LENGTH = 5;

export function ownerActionError(error: unknown): string {
    if (error instanceof WalletUserRejectedError) return WALLET_MESSAGES.canceled;
    if (error instanceof WalletNetworkMismatchError) {
        return WALLET_MESSAGES.networkMismatch(error.expected || activeNetwork.networkName);
    }
    return error instanceof Error && error.message ? error.message : 'The action failed. Try again.';
}

/**
 * Confirms, signs and records one contract-owner action.
 *
 * Signing and recording are separate steps, and a recorded signature is kept:
 * if saving fails after the contract has changed, "Try again" only saves. It
 * never asks for a second transaction.
 */
export function OwnerActionDialog({
    open,
    onOpenChange,
    title,
    description,
    consequences,
    confirmLabel,
    destructive = false,
    needsReason = true,
    guardian = null,
    ready = true,
    children,
    sign,
    record,
    successMessage,
    onDone,
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    title: string;
    description: ReactNode;
    consequences?: string[];
    confirmLabel: string;
    destructive?: boolean;
    needsReason?: boolean;
    /** The emergency wallet, for the one action it may sign besides the owner. */
    guardian?: string | null;
    /** False while the fields passed as children are incomplete. */
    ready?: boolean;
    children?: ReactNode;
    /** The transaction hash, or null when the contract needs no change. */
    sign: (signer: StellarSigner) => Promise<string | null>;
    record: (transactionHash: string | null, reason: string) => Promise<void>;
    successMessage: string;
    onDone: () => void;
}) {
    const { signer } = useStellarAccount();
    const { address, isOwner, isChecking, checkFailed, recheck, contractOwner } = useContractOwner();
    const [reason, setReason] = useState('');
    const [step, setStep] = useState<'idle' | 'signing' | 'saving'>('idle');
    const [error, setError] = useState('');
    const [signed, setSigned] = useState<{ hash: string | null } | null>(null);

    const canSign = isOwner || Boolean(address && guardian && address === guardian);
    const busy = step !== 'idle';
    const reasonReady = !needsReason || reason.trim().length >= MIN_REASON_LENGTH;

    const close = (next: boolean) => {
        if (busy) return;
        onOpenChange(next);
        if (!next) {
            setReason('');
            setError('');
            setSigned(null);
        }
    };

    const run = async () => {
        setError('');
        let result = signed;
        try {
            if (!result) {
                if (!signer) throw new Error('Connect the wallet first.');
                setStep('signing');
                result = { hash: await sign(signer) };
                // Nothing signed means nothing to protect: a retry asks again.
                if (result.hash) setSigned(result);
            }
            setStep('saving');
            await record(result.hash, reason.trim());
            toast.success(successMessage);
            setStep('idle');
            setReason('');
            setSigned(null);
            onOpenChange(false);
            onDone();
        } catch (err) {
            if (!(err instanceof WalletUserRejectedError)) {
                captureException(err, { context: 'ownerAction', action: confirmLabel });
            }
            setError(
                result?.hash
                    ? `The contract was changed, but saving the record failed: ${ownerActionError(err)} Try again to save it; no new transaction is needed.`
                    : ownerActionError(err),
            );
            setStep('idle');
        }
    };

    return (
        <Dialog open={open} onOpenChange={close}>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>{title}</DialogTitle>
                    <DialogDescription>{description}</DialogDescription>
                </DialogHeader>

                {consequences && consequences.length > 0 && (
                    <ul className="list-disc space-y-1 rounded-lg border border-warning/25 bg-warning/8 py-3 pr-4 pl-8 text-sm text-foreground">
                        {consequences.map((line) => (
                            <li key={line}>{line}</li>
                        ))}
                    </ul>
                )}

                {children}

                {needsReason && (
                    <div className="space-y-2">
                        <Label htmlFor="owner-action-reason">Reason</Label>
                        <Textarea
                            id="owner-action-reason"
                            value={reason}
                            onChange={(event) => setReason(event.target.value)}
                            maxLength={500}
                            disabled={busy}
                            aria-describedby="owner-action-reason-hint"
                        />
                        <p id="owner-action-reason-hint" className="text-xs text-muted-foreground">
                            Kept in the activity log. Only administrators can read it.
                        </p>
                    </div>
                )}

                {!address ? (
                    <div className="space-y-3 rounded-lg border border-border bg-secondary/40 p-4">
                        <p className="text-sm text-foreground">
                            {guardian
                                ? 'This is signed by the contract owner wallet or the emergency wallet. Connect either to continue.'
                                : 'This is signed by the contract owner wallet. Connect it to continue.'}
                        </p>
                        <ConnectWallet />
                    </div>
                ) : checkFailed && !canSign ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/25 bg-warning/8 p-4 text-sm text-foreground">
                        <p>Could not check the wallet against the contract.</p>
                        <Button size="sm" variant="outline" onClick={recheck}>
                            Check again
                        </Button>
                    </div>
                ) : !isChecking && !canSign ? (
                    <div className="rounded-lg border border-warning/25 bg-warning/8 p-4 text-sm text-foreground">
                        <p>The connected wallet is not the contract owner. Switch to:</p>
                        <p className="mt-1 font-mono text-xs break-all">
                            {contractOwner}
                        </p>
                        {guardian && (
                            <>
                                <p className="mt-2">Or to the emergency wallet:</p>
                                <p className="mt-1 font-mono text-xs break-all">{guardian}</p>
                            </>
                        )}
                    </div>
                ) : null}

                {error && (
                    <p
                        role="alert"
                        className="rounded-lg border border-destructive/25 bg-destructive/8 px-4 py-3 text-sm break-words text-destructive"
                    >
                        {error}
                    </p>
                )}

                <DialogFooter>
                    <Button variant="outline" onClick={() => close(false)} disabled={busy}>
                        Cancel
                    </Button>
                    <Button
                        variant={destructive ? 'destructive' : 'default'}
                        onClick={run}
                        disabled={busy || !ready || !reasonReady || (!signed && (!canSign || !signer))}
                    >
                        {step === 'signing'
                            ? 'Waiting for the wallet…'
                            : step === 'saving'
                              ? 'Saving…'
                              : signed
                                ? 'Try again'
                                : address && isChecking && !canSign
                                  ? 'Checking wallet…'
                                  : confirmLabel}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
