'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { CheckCircle2, ExternalLink, ShieldAlert } from 'lucide-react';
import { ownerActionError } from '@/components/admin/OwnerActionDialog';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useStellarAccount } from '@/contexts/StellarContext';
import { api } from '@/lib/client/apiClient';
import { authorizeIssuer, isAuthorizedIssuer, isValidStellarAddress } from '@/lib/contracts';
import { captureException } from '@/lib/debug';
import { getExplorerTxUrl } from '@/lib/stellar';
import { WalletUserRejectedError } from '@/lib/wallet/types';

type Outcome =
    | { kind: 'authorized'; address: string; hash?: string; note?: string }
    | { kind: 'not-authorized'; address: string }
    | { kind: 'error'; message: string };

/** Grants a wallet issuing rights. Rendered only for the contract owner's wallet. */
export function AuthorizeIssuer() {
    const { address, signer } = useStellarAccount();
    const requested = useSearchParams().get('wallet') ?? '';
    const [wallet, setWallet] = useState(requested);
    const [busy, setBusy] = useState<'checking' | 'authorizing' | null>(null);
    const [outcome, setOutcome] = useState<Outcome | null>(null);

    useEffect(() => {
        setWallet(requested);
        setOutcome(null);
    }, [requested]);

    const target = wallet.trim();

    const targetIsValid = () => {
        if (isValidStellarAddress(target)) return true;
        setOutcome({
            kind: 'error',
            message: 'This is not a Stellar wallet address. It starts with G and has 56 characters.',
        });
        return false;
    };

    const check = async () => {
        if (!targetIsValid()) return;
        setBusy('checking');
        setOutcome(null);
        try {
            const authorized = await isAuthorizedIssuer(target, address ?? '');
            setOutcome({ kind: authorized ? 'authorized' : 'not-authorized', address: target });
        } catch (error) {
            captureException(error, { context: 'checkAuthorization' });
            setOutcome({ kind: 'error', message: ownerActionError(error) });
        } finally {
            setBusy(null);
        }
    };

    const authorize = async () => {
        if (!signer || !targetIsValid()) return;
        setBusy('authorizing');
        setOutcome(null);
        try {
            // An authorized wallet needs no transaction, only its record brought
            // up to date.
            const already = await isAuthorizedIssuer(target, address ?? '');
            const hash = already ? undefined : await authorizeIssuer(signer, target);
            let note = already ? 'It already had issuing rights, so nothing was signed.' : undefined;
            try {
                await api.post('/api/admin/update-authorization', {
                    walletAddress: target,
                    transactionHash: hash,
                });
            } catch (error) {
                captureException(error, { context: 'syncAuthorization' });
                note = `The institution's record was not updated: ${ownerActionError(error)} Choose Authorize again to update it; no new transaction is needed.`;
            }
            setOutcome({ kind: 'authorized', address: target, hash, note });
        } catch (error) {
            if (!(error instanceof WalletUserRejectedError)) {
                captureException(error, { context: 'handleAuthorizeWallet' });
            }
            setOutcome({ kind: 'error', message: ownerActionError(error) });
        } finally {
            setBusy(null);
        }
    };

    return (
        <Card className="max-w-2xl gap-0 p-6">
            <form
                onSubmit={(event) => {
                    event.preventDefault();
                    authorize();
                }}
            >
                <Label htmlFor="walletAddress">Wallet address to authorize</Label>
                <Input
                    id="walletAddress"
                    placeholder="G…"
                    value={wallet}
                    onChange={(event) => {
                        setWallet(event.target.value);
                        setOutcome(null);
                    }}
                    spellCheck={false}
                    autoComplete="off"
                    className="mt-2 font-mono text-sm"
                    aria-describedby="walletAddress-hint"
                />
                <p id="walletAddress-hint" className="mt-2 text-sm text-muted-foreground">
                    Check it against what the institution sent you. Once authorized, this wallet can
                    issue credentials immediately.
                </p>

                <div className="mt-5 flex flex-col gap-3 sm:flex-row">
                    <Button type="submit" disabled={busy !== null || !target || !signer}>
                        {busy === 'authorizing' ? 'Authorizing…' : 'Authorize wallet'}
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        onClick={check}
                        disabled={busy !== null || !target}
                    >
                        {busy === 'checking' ? 'Checking…' : 'Check status'}
                    </Button>
                </div>
            </form>

            <div aria-live="polite">
                {outcome?.kind === 'authorized' && (
                    <div className="mt-5 flex items-start gap-3 rounded-lg border border-success/25 bg-success/8 p-4">
                        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" />
                        <div className="min-w-0 text-sm">
                            <p className="font-semibold text-foreground">
                                Authorized to issue credentials
                            </p>
                            <p className="mt-1 font-mono text-xs break-all text-muted-foreground">
                                {outcome.address}
                            </p>
                            {outcome.note && (
                                <p className="mt-2 text-muted-foreground">{outcome.note}</p>
                            )}
                            {outcome.hash && (
                                <a
                                    href={getExplorerTxUrl(outcome.hash)}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="mt-2 inline-flex items-center gap-1 text-primary hover:underline"
                                >
                                    View transaction
                                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                                </a>
                            )}
                        </div>
                    </div>
                )}
                {outcome?.kind === 'not-authorized' && (
                    <div className="mt-5 flex items-start gap-3 rounded-lg border border-warning/25 bg-warning/8 p-4">
                        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
                        <div className="min-w-0 text-sm">
                            <p className="font-semibold text-foreground">
                                Not authorized to issue credentials
                            </p>
                            <p className="mt-1 font-mono text-xs break-all text-muted-foreground">
                                {outcome.address}
                            </p>
                        </div>
                    </div>
                )}
                {outcome?.kind === 'error' && (
                    <p
                        role="alert"
                        className="mt-5 rounded-lg border border-destructive/25 bg-destructive/8 p-4 text-sm break-words text-destructive"
                    >
                        {outcome.message}
                    </p>
                )}
            </div>
        </Card>
    );
}
