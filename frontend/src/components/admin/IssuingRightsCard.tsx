'use client';

import { useState } from 'react';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { OwnerActionDialog } from '@/components/admin/OwnerActionDialog';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { adminFetch, type AdminInstitutionSummary } from '@/lib/adminApi';
import { authorizeIssuer, isAuthorizedIssuer, revokeIssuer } from '@/lib/contracts';

/** What the contract says about this institution, against what the database says. */
function describe(institution: AdminInstitutionSummary): { title: string; body: string } {
    const { authorizedOnChain: onChain, status } = institution;
    if (!institution.walletAddress) {
        return { title: 'No wallet', body: 'There is no wallet to give issuing rights to yet.' };
    }
    if (onChain == null) {
        return {
            title: 'Could not check the contract',
            body: 'The Stellar network did not answer. Reload the page to try again.',
        };
    }
    if (onChain && status !== 'verified') {
        return {
            title: 'Can issue credentials, but is not marked verified',
            body: 'The contract authorizes this wallet. Update the record to match, or suspend it.',
        };
    }
    if (onChain) {
        return { title: 'Can issue credentials', body: 'The contract authorizes its wallet.' };
    }
    if (status === 'verified') {
        return {
            title: 'Cannot issue, but is marked verified',
            body: 'The contract does not authorize this wallet. Authorize it, or suspend the institution.',
        };
    }
    return status === 'suspended'
        ? {
              title: 'Suspended',
              body: 'It cannot issue. Credentials issued before stay valid unless you revoke them.',
          }
        : { title: 'Cannot issue yet', body: 'Authorize its wallet once you have checked who they are.' };
}

export function IssuingRightsCard({
    institution,
    onChanged,
}: {
    institution: AdminInstitutionSummary;
    onChanged: () => void;
}) {
    const [dialog, setDialog] = useState<'authorize' | 'suspend' | null>(null);
    const { authorizedOnChain: onChain, status, walletAddress } = institution;
    const { title, body } = describe(institution);

    const canAuthorize = Boolean(walletAddress) && onChain != null && !(onChain && status === 'verified');
    const canSuspend = Boolean(walletAddress) && onChain != null && (onChain || status !== 'suspended');
    const inSync = onChain === true && status === 'verified';

    return (
        <Card className="gap-0 p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-start gap-3">
                    {inSync ? (
                        <ShieldCheck className="mt-0.5 h-6 w-6 shrink-0 text-success" />
                    ) : (
                        <ShieldAlert className="mt-0.5 h-6 w-6 shrink-0 text-warning" />
                    )}
                    <div>
                        <h2 className="text-base font-semibold text-foreground">{title}</h2>
                        <p className="mt-1 max-w-prose text-sm text-muted-foreground">{body}</p>
                    </div>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                    {canAuthorize && (
                        <Button size="sm" onClick={() => setDialog('authorize')}>
                            {onChain ? 'Mark verified' : status === 'suspended' ? 'Reinstate' : 'Authorize'}
                        </Button>
                    )}
                    {canSuspend && (
                        <Button size="sm" variant="outline" onClick={() => setDialog('suspend')}>
                            Suspend
                        </Button>
                    )}
                </div>
            </div>

            <OwnerActionDialog
                open={dialog === 'authorize'}
                onOpenChange={(open) => setDialog(open ? 'authorize' : null)}
                title={`Allow ${institution.name} to issue?`}
                description={
                    <>
                        This wallet will be able to issue credentials immediately. Check it against
                        what the institution sent you:
                        <span className="mt-2 block font-mono text-xs break-all text-foreground">
                            {walletAddress}
                        </span>
                    </>
                }
                confirmLabel={onChain ? 'Mark verified' : 'Authorize wallet'}
                needsReason={false}
                sign={async (signer) =>
                    (await isAuthorizedIssuer(walletAddress!, signer.address))
                        ? null
                        : authorizeIssuer(signer, walletAddress!)
                }
                record={async (transactionHash) => {
                    await adminFetch('/api/admin/update-authorization', {
                        method: 'POST',
                        body: JSON.stringify({ walletAddress, transactionHash }),
                    });
                }}
                successMessage={`${institution.name} can issue credentials`}
                onDone={onChanged}
            />
            <OwnerActionDialog
                open={dialog === 'suspend'}
                onOpenChange={(open) => setDialog(open ? 'suspend' : null)}
                title={`Suspend ${institution.name}?`}
                description="Withdraws its right to issue. You can reinstate it later."
                consequences={[
                    'It cannot issue new credentials.',
                    'Credentials it has already issued stay valid. Revoke those separately if needed.',
                    'It cannot revoke credentials either. You still can.',
                ]}
                confirmLabel="Suspend institution"
                destructive
                sign={async (signer) =>
                    // Asked now, not when the page loaded. The server checks the
                    // contract again before it records anything.
                    (await isAuthorizedIssuer(walletAddress!, signer.address))
                        ? revokeIssuer(signer, walletAddress!)
                        : null
                }
                record={async (transactionHash, reason) => {
                    await adminFetch(`/api/admin/institutions/${institution.id}/suspend`, {
                        method: 'POST',
                        body: JSON.stringify({
                            reason,
                            transactionHash: transactionHash ?? undefined,
                        }),
                    });
                }}
                successMessage={`${institution.name} is suspended`}
                onDone={onChanged}
            />
        </Card>
    );
}
