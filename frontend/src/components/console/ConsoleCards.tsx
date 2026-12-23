'use client';

import type { ReactNode } from 'react';
import { AlertCircle, Shield, Wallet } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { ConnectWallet } from '@/components/ui/ConnectWallet';

/** Label / value pair used by the account-information cards. */
export function InfoField({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {label}
            </p>
            <p className="mt-1 font-medium text-foreground">{children}</p>
        </div>
    );
}

export function WalletStatus({ address, linking }: { address: string | null; linking?: boolean }) {
    if (!address) {
        return <span className="text-warning">Not connected</span>;
    }
    return (
        <span className="inline-flex items-center gap-2 text-success">
            <span className="flex h-2 w-2 rounded-full bg-success" />
            {linking ? 'Linking' : 'Connected'}: {address.slice(0, 6)}…{address.slice(-4)}
        </span>
    );
}

export function WalletPromptCard({ message }: { message: string }) {
    return (
        <Card className="border-warning/25 bg-warning/8 p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-warning/15 text-warning">
                        <Wallet className="h-5 w-5" />
                    </span>
                    <div className="min-w-0">
                        <h2 className="text-base font-semibold text-foreground">Connect your wallet</h2>
                        <p className="mt-1 text-sm text-muted-foreground">{message}</p>
                    </div>
                </div>
                <div className="shrink-0">
                    <ConnectWallet />
                </div>
            </div>
        </Card>
    );
}

const NOT_ISSUING_NOTICES: Record<string, { title: string; message: string }> = {
    suspended: {
        title: 'Issuing is suspended',
        message:
            'Acredia has suspended your institution, so it cannot issue or revoke credentials. Credentials you already issued stay valid. Contact Acredia to resolve this.',
    },
    rejected: {
        title: 'Your institution was not approved',
        message: 'It cannot issue credentials. Contact Acredia if you think this is a mistake.',
    },
};

const WAITING_NOTICE = {
    title: 'Waiting for approval',
    message:
        'You can issue credentials once Acredia has approved your institution and authorized its wallet.',
};

/**
 * Says why an institution cannot issue: on the overview, and instead of the
 * issuance UI, until an administrator has approved it and authorized its wallet.
 */
export function VerificationRequiredCard({ status }: { status: string }) {
    const { title, message } = NOT_ISSUING_NOTICES[status] ?? WAITING_NOTICE;
    return (
        <Card className="border-warning/25 bg-warning/8 p-8 text-center">
            <Shield className="mx-auto mb-4 h-12 w-12 text-warning" />
            <h2 className="text-lg font-bold text-foreground">{title}</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">{message}</p>
        </Card>
    );
}

/**
 * Terminal state: the institution row could not be loaded.
 *
 * `unlinked` distinguishes the two ways this happens. Since Issue #239 removed
 * self-signup, an account with no institution is a half-finished provisioning
 * — the administrator has to finish it — rather than a transient load failure
 * a reload could fix. Saying "reload the page" there would be dead advice.
 */
export function InstitutionUnavailableCard({ unlinked = false }: { unlinked?: boolean }) {
    return (
        <Card className="border-destructive/25 bg-destructive/8 p-6">
            <div className="flex items-start gap-3">
                <AlertCircle className="mt-0.5 h-6 w-6 shrink-0 text-destructive" />
                <div className="min-w-0">
                    <h3 className="text-base font-semibold text-foreground">
                        {unlinked
                            ? 'Account not linked to an institution'
                            : 'Institution profile unavailable'}
                    </h3>
                    <p className="mt-1 text-sm text-muted-foreground">
                        {unlinked
                            ? 'Your account is not linked to an institution. Contact your Acredia administrator to finish setting it up.'
                            : 'We could not load your institution profile. Reload the page, and contact support if the problem persists.'}
                    </p>
                </div>
            </div>
        </Card>
    );
}
