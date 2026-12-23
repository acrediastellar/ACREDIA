'use client';

import { useCallback, useEffect, useState } from 'react';
import { CirclePause, CirclePlay, ExternalLink, RefreshCw } from 'lucide-react';
import { ConsolePage } from '@/components/console/ConsoleShell';
import { OwnerActionDialog } from '@/components/admin/OwnerActionDialog';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { adminFetch } from '@/lib/adminApi';
import type { ContractControls } from '@/lib/contractReads';
import {
    cancelOwnerTransfer,
    isValidStellarAddress,
    setContractGuardian,
    setContractPaused,
} from '@/lib/contracts';
import { captureException } from '@/lib/debug';
import { runtimeConfig } from '@/lib/runtimeConfig';
import { activeNetwork, getExplorerAddressUrl } from '@/lib/stellar';

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div>
            <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-sm break-all text-foreground">{children}</dd>
        </div>
    );
}

type OpenDialog = 'pause' | 'guardian' | 'remove-guardian' | 'cancel-transfer' | null;

async function recordChange(action: string, transactionHash: string | null, reason: string) {
    await adminFetch('/api/admin/contract-state', {
        method: 'POST',
        body: JSON.stringify({ action, reason, transactionHash }),
    });
}

export default function AdminContractPage() {
    const [contract, setContract] = useState<ContractControls | null>(null);
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(true);
    const [dialog, setDialog] = useState<OpenDialog>(null);
    const [newGuardian, setNewGuardian] = useState('');

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const data = await adminFetch<{ contract: ContractControls }>('/api/admin/contract-state');
            setContract(data.contract);
            setError('');
        } catch (err) {
            captureException(err, { context: 'adminContract' });
            // An old state must not be shown as current.
            setContract(null);
            setError(err instanceof Error ? err.message : 'Could not read the contract');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        load();
    }, [load]);

    const paused = contract?.paused ?? false;
    const guardian = contract?.guardian ?? null;
    const guardianInput = newGuardian.trim();
    const guardianProblem = !guardianInput
        ? ''
        : !isValidStellarAddress(guardianInput)
          ? 'This is not a Stellar wallet address. It starts with G and has 56 characters.'
          : guardianInput === contract?.owner
            ? 'Use a different wallet from the owner.'
            : guardianInput === guardian
              ? 'This is already the emergency wallet.'
              : '';
    const dialogProps = (name: Exclude<OpenDialog, null>) => ({
        open: dialog === name,
        onOpenChange: (open: boolean) => {
            setDialog(open ? name : null);
            if (!open) setNewGuardian('');
        },
        onDone: load,
    });

    return (
        <ConsolePage
            title="Contract"
            subtitle="The credential contract's live state, and the emergency stop"
            actions={
                <Button variant="outline" size="sm" onClick={load} disabled={loading}>
                    <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
                    Refresh
                </Button>
            }
        >
            {error ? (
                <Card className="gap-0 border-destructive/25 bg-destructive/8 p-6">
                    <p className="text-sm font-semibold text-destructive" role="alert">
                        {error}
                    </p>
                    <div className="mt-4">
                        <Button variant="outline" size="sm" onClick={load}>
                            Try again
                        </Button>
                    </div>
                </Card>
            ) : !contract ? (
                <Card className="gap-0 p-6">
                    <Skeleton className="h-6 w-48" />
                    <Skeleton className="mt-4 h-4 w-full max-w-md" />
                </Card>
            ) : (
                <div className="space-y-6">
                    <Card
                        className={`gap-0 p-6 ${paused ? 'border-destructive/30 bg-destructive/8' : ''}`}
                    >
                        <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
                            <div className="flex min-w-0 items-start gap-3">
                                {paused ? (
                                    <CirclePause className="mt-0.5 h-6 w-6 shrink-0 text-destructive" />
                                ) : (
                                    <CirclePlay className="mt-0.5 h-6 w-6 shrink-0 text-success" />
                                )}
                                <div>
                                    <h2 className="text-lg font-semibold text-foreground">
                                        {paused ? 'The contract is paused' : 'The contract is running'}
                                    </h2>
                                    <p className="mt-1 max-w-prose text-sm text-muted-foreground">
                                        {paused
                                            ? 'Institutions cannot issue or revoke credentials. You still can revoke, and verification still works.'
                                            : 'Authorized institutions can issue and revoke credentials.'}
                                    </p>
                                </div>
                            </div>
                            <Button
                                variant={paused ? 'default' : 'destructive'}
                                className="shrink-0"
                                onClick={() => setDialog('pause')}
                            >
                                {paused ? 'Resume contract' : 'Pause contract'}
                            </Button>
                        </div>
                    </Card>

                    {contract.pendingOwner && (
                        <Card className="gap-0 border-warning/30 bg-warning/8 p-6">
                            <h2 className="text-base font-semibold text-foreground">
                                Ownership transfer waiting
                            </h2>
                            <p className="mt-1 text-sm text-muted-foreground">
                                This wallet can take over the contract at any time by accepting. If
                                you did not start this, treat it as an incident.
                            </p>
                            <p className="mt-2 font-mono text-xs break-all text-foreground">
                                {contract.pendingOwner}
                            </p>
                            <div className="mt-4">
                                <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => setDialog('cancel-transfer')}
                                >
                                    Cancel transfer
                                </Button>
                            </div>
                        </Card>
                    )}

                    {contract.pendingUpgrade && (
                        <Card className="gap-0 border-warning/30 bg-warning/8 p-6">
                            <h2 className="text-base font-semibold text-foreground">
                                Contract upgrade waiting
                            </h2>
                            <p className="mt-1 text-sm text-muted-foreground">
                                It can be applied from ledger{' '}
                                {contract.pendingUpgrade.readyLedger.toLocaleString()}. If you did
                                not start this, treat it as an incident.
                            </p>
                            <p className="mt-2 font-mono text-xs break-all text-foreground">
                                {contract.pendingUpgrade.wasmHash}
                            </p>
                        </Card>
                    )}

                    <Card className="gap-0 p-6">
                        <h2 className="text-base font-semibold text-foreground">
                            Emergency wallet
                        </h2>
                        <p className="mt-1 max-w-prose text-sm text-muted-foreground">
                            A second wallet that can pause the contract and do nothing else. It lets
                            someone act at once when the owner wallet is not at hand. Only the owner
                            can resume.
                        </p>
                        <p
                            className={`mt-3 text-sm break-all text-foreground ${guardian ? 'font-mono text-xs' : ''}`}
                        >
                            {guardian ?? 'Not set'}
                        </p>
                        <div className="mt-4 flex flex-wrap gap-3">
                            <Button variant="outline" size="sm" onClick={() => setDialog('guardian')}>
                                {guardian ? 'Replace' : 'Set emergency wallet'}
                            </Button>
                            {guardian && (
                                <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => setDialog('remove-guardian')}
                                >
                                    Remove
                                </Button>
                            )}
                        </div>
                    </Card>

                    <Card className="gap-0 p-6">
                        <h2 className="text-base font-semibold text-foreground">Details</h2>
                        <dl className="mt-4 grid gap-5 sm:grid-cols-2">
                            <Fact label="Network">{activeNetwork.networkName}</Fact>
                            <Fact label="Pending changes">
                                {contract.pendingOwner || contract.pendingUpgrade
                                    ? 'See above'
                                    : 'None'}
                            </Fact>
                            <Fact label="Contract">
                                <span className="font-mono text-xs">
                                    {runtimeConfig.contracts.CREDENTIAL_NFT}
                                </span>
                            </Fact>
                            <Fact label="Owner">
                                <span className="font-mono text-xs">{contract.owner}</span>
                                {contract.owner.startsWith('G') && (
                                    <a
                                        href={getExplorerAddressUrl(contract.owner)}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="mt-1 flex w-fit items-center gap-1 text-xs text-primary hover:underline"
                                    >
                                        View account
                                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                    </a>
                                )}
                            </Fact>
                        </dl>
                    </Card>
                </div>
            )}

            <OwnerActionDialog
                {...dialogProps('pause')}
                guardian={paused ? null : guardian}
                title={paused ? 'Resume the contract?' : 'Pause the contract?'}
                description={
                    paused
                        ? 'Institutions will be able to issue and revoke credentials again.'
                        : 'Use this in an emergency, such as a stolen institution wallet or a suspected bug.'
                }
                consequences={
                    paused
                        ? undefined
                        : [
                              'Every institution stops issuing immediately.',
                              'Institutions cannot revoke either. You still can.',
                              'Existing credentials can still be verified.',
                          ]
                }
                confirmLabel={paused ? 'Resume contract' : 'Pause contract'}
                destructive={!paused}
                sign={(signer) =>
                    setContractPaused(signer, !paused, signer.address !== contract?.owner)
                }
                record={(hash, reason) => recordChange(paused ? 'resume' : 'pause', hash, reason)}
                successMessage={paused ? 'Contract resumed' : 'Contract paused'}
            />
            <OwnerActionDialog
                {...dialogProps('guardian')}
                title={guardian ? 'Replace the emergency wallet?' : 'Set an emergency wallet?'}
                description="This wallet will be able to pause the contract. It cannot resume it, issue, revoke or change anything else."
                consequences={guardian ? ['The current emergency wallet stops working.'] : undefined}
                confirmLabel={guardian ? 'Replace wallet' : 'Set wallet'}
                ready={Boolean(guardianInput) && !guardianProblem}
                sign={(signer) => setContractGuardian(signer, guardianInput)}
                record={(hash, reason) => recordChange('set_guardian', hash, reason)}
                successMessage="Emergency wallet saved"
            >
                <div className="space-y-2">
                    <Label htmlFor="guardian-address">Wallet address</Label>
                    <Input
                        id="guardian-address"
                        value={newGuardian}
                        onChange={(event) => setNewGuardian(event.target.value)}
                        placeholder="G…"
                        spellCheck={false}
                        autoComplete="off"
                        className="font-mono text-sm"
                        aria-invalid={Boolean(guardianProblem)}
                        aria-describedby="guardian-address-problem"
                    />
                    <p id="guardian-address-problem" className="text-xs text-destructive">
                        {guardianProblem}
                    </p>
                </div>
            </OwnerActionDialog>
            <OwnerActionDialog
                {...dialogProps('remove-guardian')}
                title="Remove the emergency wallet?"
                description="Only the owner wallet will be able to pause the contract."
                confirmLabel="Remove wallet"
                destructive
                sign={(signer) => setContractGuardian(signer, null)}
                record={(hash, reason) => recordChange('set_guardian', hash, reason)}
                successMessage="Emergency wallet removed"
            />
            <OwnerActionDialog
                {...dialogProps('cancel-transfer')}
                title="Cancel the ownership transfer?"
                description="The proposed wallet will no longer be able to take over the contract."
                confirmLabel="Cancel transfer"
                sign={(signer) => cancelOwnerTransfer(signer)}
                record={(hash, reason) => recordChange('cancel_owner_transfer', hash, reason)}
                successMessage="Ownership transfer cancelled"
            />
        </ConsolePage>
    );
}
