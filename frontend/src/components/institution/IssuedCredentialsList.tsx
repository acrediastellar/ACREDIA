'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { api, ApiAuthError } from '@/lib/client/apiClient';
import { useSearchParams, useRouter, usePathname } from 'next/navigation';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ListSearchInput } from '@/components/console/ListSearchInput';
import { Skeleton } from '@/components/ui/skeleton';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { revokeCredentialById, type CredentialRevokeProgressStep } from '@/lib/credentialService';
import { CredentialDocumentCheck } from '@/components/student/CredentialDocumentCheck';
import { getCredentialDocumentUrl } from '@/lib/credentialDocumentAccess';
import { formatValidThrough } from '@/lib/credentialStatus';
import { getExplorerTxUrl, activeNetwork } from '@/lib/stellar';
import {
    WalletNetworkMismatchError,
    WalletUserRejectedError,
    WALLET_MESSAGES,
} from '@/lib/wallet/types';
import {
    ExternalLink,
    FileText,
    Calendar,
    User,
    Award,
    Loader2,
    RefreshCw,
    AlertCircle,
    XCircle,
} from 'lucide-react';
import { formatIssueDate } from '@/lib/credentialValidation';
import { formatCredentialType } from '@/lib/utils';
import { useStellarAccount } from '@/contexts/StellarContext';
import { toast } from 'sonner';

interface IssuedCredentialsListProps {
    institutionId: string;
    refreshTrigger?: number;
}

interface Credential {
    id: string;
    token_id: string;
    /** SHA-256 of the private document, when one was attached (review §3.11). */
    document_sha256?: string | null;
    expires_at?: string | null;
    blockchain_hash: string;
    metadata: {
        credentialData?: {
            studentName?: string;
            degree?: string;
            major?: string;
            gpa?: string;
            issueDate?: string;
            credentialType?: string;
        };
    } | null;
    issued_at: string;
    revoked: boolean;
    issuer_wallet_address?: string | null;
    /** The wallet that signed. Absent for credentials from a contract without staff wallets. */
    issued_by_wallet_address?: string | null;
    issued_by_name?: string | null;
}

/** The staff wallet that signed, or null when the institution's main wallet did. */
function staffSigner(credential: Credential): string | null {
    const signer = credential.issued_by_wallet_address;
    return signer && signer !== credential.issuer_wallet_address ? signer : null;
}

import { captureException } from '@/lib/debug';

const PAGE_SIZE = 10;

const revokeStageLabels: Record<CredentialRevokeProgressStep, string> = {
    simulating: 'Simulating transaction...',
    'awaiting-signature': 'Awaiting signature in wallet...',
    submitting: 'Submitting transaction to Stellar...',
    confirming: 'Confirming on-chain...',
};

export function IssuedCredentialsList({ refreshTrigger }: IssuedCredentialsListProps) {
    const router     = useRouter();
    const pathname   = usePathname();
    const searchParams = useSearchParams();

    const page     = Math.max(1, parseInt(searchParams.get('page')   ?? '1'));
    const search   = searchParams.get('search')   ?? '';
    const status   = searchParams.get('status')   ?? 'all';
    const dateFrom = searchParams.get('dateFrom') ?? '';
    const dateTo   = searchParams.get('dateTo')   ?? '';

    const [credentials, setCredentials]   = useState<Credential[]>([]);
    const [total, setTotal]               = useState(0);
    const [totalPages, setTotalPages]     = useState(0);
    const [isLoading, setIsLoading]       = useState(true);
    // The page stays up while a search or filter reloads it, so the search box
    // keeps the cursor. Only the first load shows the skeleton.
    const [loadedOnce, setLoadedOnce] = useState(false);
    const latestLoad = useRef(0);
    const [error, setError]               = useState<string | null>(null);
    const [revokeDialogOpen, setRevokeDialogOpen]   = useState(false);
    const [credentialToRevoke, setCredentialToRevoke] = useState<Credential | null>(null);
    const [isRevoking, setIsRevoking]     = useState(false);
    const [revokeStage, setRevokeStage]   = useState<CredentialRevokeProgressStep | null>(null);
    const [revokeTxHash, setRevokeTxHash] = useState<string | null>(null);
    const { address, signer } = useStellarAccount();

    const updateParams = useCallback((updates: Record<string, string>) => {
        const params = new URLSearchParams(searchParams.toString());
        Object.entries(updates).forEach(([k, v]) => {
            if (v) params.set(k, v);
            else params.delete(k);
        });
        if (!('page' in updates)) params.set('page', '1');
        router.replace(`${pathname}?${params.toString()}`);
    }, [searchParams, router, pathname]);

    const loadCredentials = useCallback(async () => {
        const load = ++latestLoad.current;
        try {
            setIsLoading(true);
            setError(null);

            const json = await api.get<{
                success: true;
                credentials?: Credential[];
                total?: number;
                totalPages?: number;
            }>('/api/institution/credentials', {
                page,
                pageSize: PAGE_SIZE,
                ...(search && { search }),
                ...(status !== 'all' && { status }),
                ...(dateFrom && { dateFrom }),
                ...(dateTo && { dateTo }),
            });

            if (load !== latestLoad.current) return; // A newer search has started.
            setCredentials(json.credentials ?? []);
            setTotal(json.total ?? 0);
            setTotalPages(json.totalPages ?? 0);
        } catch (err: unknown) {
            if (load !== latestLoad.current) return;
            if (err instanceof ApiAuthError && !err.payload) {
                setCredentials([]);
                return;
            }
            captureException(err, { context: 'loadCredentials' });
            setError((err instanceof Error ? err.message : String(err)) || 'Failed to load credentials');
        } finally {
            if (load === latestLoad.current) {
                setIsLoading(false);
                setLoadedOnce(true);
            }
        }
    }, [page, search, status, dateFrom, dateTo]);

    useEffect(() => {
        loadCredentials();
    }, [loadCredentials, refreshTrigger]);

    const handleRevokeClick = (credential: Credential) => {
        setCredentialToRevoke(credential);
        setRevokeDialogOpen(true);
    };

    const handleRevokeConfirm = async () => {
        // Revocation needs a signature, so the signer is the real requirement.
        if (!signer) { toast.error('Connect your wallet first.'); return; }
        if (!credentialToRevoke) { toast.error('No credential selected'); return; }

        setIsRevoking(true);
        setRevokeStage(null);
        setRevokeTxHash(null);
        try {
            await revokeCredentialById(credentialToRevoke.id, signer, (stage, txHash) => {
                setRevokeStage(stage);
                if (txHash) {
                    setRevokeTxHash(txHash);
                }
            });
            toast.success('Credential revoked');
            setRevokeDialogOpen(false);
            setCredentialToRevoke(null);
            setRevokeStage(null);
            setRevokeTxHash(null);
            await loadCredentials(); // Refresh list
        } catch (err: unknown) {
            captureException(err, { context: 'handleRevokeConfirm' });

            // Show user-friendly error messages
            let errorMessage = 'Failed to revoke credential';

            if (err instanceof WalletUserRejectedError) {
                errorMessage = WALLET_MESSAGES.canceled;
            } else if (err instanceof WalletNetworkMismatchError) {
                errorMessage = WALLET_MESSAGES.networkMismatch(err.expected || activeNetwork.networkName);
            } else if ((err instanceof Error ? err.message : String(err))?.includes('Not authorized')) {
                errorMessage = 'Only the institution that issued this credential can revoke it';
            } else if ((err instanceof Error ? err.message : String(err))?.includes('already revoked')) {
                errorMessage = 'This credential has already been revoked';
            } else if (err instanceof Error) {
                errorMessage = err.message;
            }
            toast.error(errorMessage, { duration: 5000 });
        } finally {
            setIsRevoking(false);
        }
    };

    // ── Loading skeleton ───────────────────────────────────────────────────────
    if (isLoading && !loadedOnce) {
        return (
            <Card className="p-6">
                <div className="flex items-center justify-between mb-6">
                    <h2 className="text-2xl font-bold text-foreground">Issued credentials</h2>
                    <Skeleton className="h-9 w-24" />
                </div>
                
                <div className="mb-6">
                    <Skeleton className="h-10 w-full" />
                </div>

                <div className="space-y-4">
                    {[1, 2, 3].map((i) => (
                        <Skeleton key={i} className="h-40 w-full rounded-xl" />
                    ))}
                </div>
            </Card>
        );
    }

    if (error) {
        return (
            <Card className="p-8">
                <div className="flex flex-col items-center justify-center space-y-4">
                    <AlertCircle className="h-12 w-12 text-destructive" />
                    <p className="text-destructive">{error}</p>
                    <Button onClick={loadCredentials} variant="outline">
                        <RefreshCw className="mr-2 h-4 w-4" />
                        Retry
                    </Button>
                </div>
            </Card>
        );
    }

    return (
        <Card className="p-6">
            {/* The page heading now lives in the console shell, so this card
                only carries its own actions. */}
            <div className="flex items-center justify-end mb-6">
                <Button onClick={loadCredentials} variant="outline" size="sm" className="border-border text-foreground hover:bg-secondary">
                    <RefreshCw className={`mr-2 h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
                    Refresh
                </Button>
            </div>

            {/* Filters */}
            <div className="flex flex-wrap gap-3 mb-6">
                <ListSearchInput
                    value={search}
                    placeholder="Search by name, degree or token ID"
                    onSearch={(term) => updateParams({ search: term })}
                />
                {/* These controls carry no visible label, so each needs an
                    explicit accessible name (WCAG 2.1 AA, 4.1.2). */}
                <select
                    value={status}
                    onChange={e => updateParams({ status: e.target.value })}
                    aria-label="Filter by status"
                    className="border border-border rounded-md px-3 py-2 text-sm bg-card text-foreground"
                >
                    <option value="all">All statuses</option>
                    <option value="active">Active</option>
                    <option value="revoked">Revoked</option>
                </select>
                <label className="flex items-center gap-2 text-sm text-muted-foreground">
                    From
                    <input
                        type="date"
                        value={dateFrom}
                        onChange={e => updateParams({ dateFrom: e.target.value })}
                        aria-label="Issued on or after"
                        className="border border-border rounded-md px-3 py-2 text-sm text-foreground"
                    />
                </label>
                <label className="flex items-center gap-2 text-sm text-muted-foreground">
                    To
                    <input
                        type="date"
                        value={dateTo}
                        onChange={e => updateParams({ dateTo: e.target.value })}
                        aria-label="Issued on or before"
                        className="border border-border rounded-md px-3 py-2 text-sm text-foreground"
                    />
                </label>
                {(search || status !== 'all' || dateFrom || dateTo) && (
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={() => router.replace(pathname)}
                        className="text-muted-foreground"
                    >
                        Clear filters
                    </Button>
                )}
            </div>

            <p className="mb-4 text-sm text-muted-foreground" role="status">
                {total === 1 ? '1 credential' : `${total} credentials`}
            </p>

            {/* Empty state */}
            {credentials.length === 0 ? (
                <div className="text-center py-12">
                    <FileText className="h-16 w-16 text-muted-foreground/40 mx-auto mb-4" />
                    <p className="text-muted-foreground text-lg">
                        {search || status !== 'all' || dateFrom || dateTo
                            ? 'No credentials match your filters'
                            : 'No credentials issued yet'}
                    </p>
                    {(search || status !== 'all' || dateFrom || dateTo) && (
                        <Button onClick={() => router.replace(pathname)} variant="link" className="mt-2">
                            Clear filters
                        </Button>
                    )}
                </div>
            ) : (
                <div className="space-y-4">
                    {credentials.map((credential) => (
                        <CredentialCard
                            key={credential.id}
                            credential={credential}
                            onRevoke={handleRevokeClick}
                        />
                    ))}
                </div>
            )}

            {/* Pagination */}
            {totalPages > 1 && (
                <div className="flex items-center justify-center gap-3 mt-6">
                    <Button
                        variant="outline"
                        size="sm"
                        disabled={page <= 1}
                        onClick={() => updateParams({ page: String(page - 1) })}
                    >
                        ← Prev
                    </Button>
                    <span className="text-sm text-muted-foreground">
                        Page {page} of {totalPages}
                    </span>
                    <Button
                        variant="outline"
                        size="sm"
                        disabled={page >= totalPages}
                        onClick={() => updateParams({ page: String(page + 1) })}
                    >
                        Next →
                    </Button>
                </div>
            )}

            {/* Revoke Dialog */}
            <Dialog open={revokeDialogOpen} onOpenChange={setRevokeDialogOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Revoke credential</DialogTitle>
                        <DialogDescription>
                            Anyone who checks this credential will see that it was revoked. This
                            cannot be undone.
                        </DialogDescription>
                    </DialogHeader>
                    {credentialToRevoke && (
                        <div className="py-4 space-y-4">
                            <div className="bg-secondary/40 rounded-lg p-4 space-y-2">
                                <p className="text-sm">
                                    <span className="font-medium">Student:</span>{' '}
                                    {credentialToRevoke.metadata?.credentialData?.studentName ||
                                        'Unknown'}
                                </p>
                                <p className="text-sm">
                                    <span className="font-medium">Credential:</span>{' '}
                                    {formatCredentialType(
                                        credentialToRevoke.metadata?.credentialData?.credentialType ||
                                            'credential',
                                    )}
                                </p>
                                <p className="text-sm">
                                    <span className="font-medium">Token ID:</span>{' '}
                                    {credentialToRevoke.token_id}
                                </p>
                            </div>
                            <div className="border border-warning/25 bg-warning/8 rounded-lg p-3">
                                <div className="flex items-start space-x-2">
                                    <AlertCircle className="h-5 w-5 text-warning mt-0.5 flex-shrink-0" />
                                    <div className="text-sm text-foreground">
                                        <p className="font-medium mb-1">{staffSigner(credentialToRevoke) ? 'Sign with a wallet that can revoke it' : 'Sign with the issuing wallet'}</p>
                                        <p>
                                            {staffSigner(credentialToRevoke)
                                                ? `Only ${credentialToRevoke.issued_by_name ?? 'the member of staff'}’s wallet, which issued it, or your institution’s main wallet can revoke it.`
                                                : 'Only the wallet that issued this credential can revoke it.'}
                                        </p>
                                        {address && (
                                            <p className="mt-1 font-mono text-xs break-all">Connected: {address}</p>
                                        )}
                                    </div>
                                </div>
                            </div>
                            {isRevoking && revokeStage && (
                                <div className="rounded-lg border border-primary/25 bg-primary/8 p-3 text-sm space-y-2">
                                    <div className="flex items-center space-x-2 text-primary font-medium">
                                        <Loader2 className="h-4 w-4 animate-spin flex-shrink-0" />
                                        <span>{revokeStageLabels[revokeStage]}</span>
                                    </div>
                                    {revokeTxHash && (
                                        <div className="flex items-center justify-between text-xs pt-1 border-t border-primary/20">
                                            <span className="font-mono text-muted-foreground">
                                                Transaction: {revokeTxHash.slice(0, 10)}...{revokeTxHash.slice(-8)}
                                            </span>
                                            <a
                                                href={getExplorerTxUrl(revokeTxHash)}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                                            >
                                                View on Stellar explorer <ExternalLink className="h-3.5 w-3.5" />
                                            </a>
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    )}
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setRevokeDialogOpen(false)} disabled={isRevoking}>
                            Cancel
                        </Button>
                        <Button variant="destructive" onClick={handleRevokeConfirm} disabled={isRevoking}>
                            {isRevoking ? (
                                <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Revoking…</>
                            ) : (
                                <><XCircle className="mr-2 h-4 w-4" />Revoke credential</>
                            )}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </Card>
    );
}

function CredentialCard({
    credential,
    onRevoke,
}: {
    credential: Credential;
    onRevoke: (credential: Credential) => void;
}) {
    const metadata = credential.metadata?.credentialData || {};
    const expired =
        !credential.revoked && !!credential.expires_at && Date.now() >= Date.parse(credential.expires_at);
    const blockchainUrl = credential.blockchain_hash
        ? getExplorerTxUrl(credential.blockchain_hash)
        : null;

    return (
        <div className="border border-border rounded-xl p-5 transition-all hover:border-primary/30 hover:shadow-sm">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1 space-y-3">
                    <div className="flex items-center space-x-3">
                        <Award className="h-5 w-5 text-primary" />
                        <h3 className="font-semibold text-foreground">{formatCredentialType(metadata.credentialType || 'credential')}</h3>
                        {credential.revoked ? (
                            <Badge variant="destructive">Revoked</Badge>
                        ) : expired ? (
                            <Badge className="border-warning/25 bg-warning/10 text-warning">Expired</Badge>
                        ) : (
                            <Badge className="border-success/25 bg-success/10 text-success">Active</Badge>
                        )}
                    </div>
                    <div className="flex items-center space-x-2 text-sm text-muted-foreground">
                        <User className="h-4 w-4" />
                        <span className="font-medium">Student:</span>
                        <span>{metadata.studentName || 'Unknown'}</span>
                    </div>
                    <div className="flex items-center space-x-2 text-sm text-muted-foreground">
                        <FileText className="h-4 w-4" />
                        <span className="font-medium">Degree:</span>
                        <span>{metadata.degree || 'N/A'}</span>
                        {metadata.major && <span className="text-muted-foreground">({metadata.major})</span>}
                    </div>
                    <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
                        {metadata.gpa && <div><span className="font-medium">GPA:</span> {metadata.gpa}</div>}
                        <div className="flex items-center space-x-1">
                            <Calendar className="h-4 w-4" />
                            <span>
                                {metadata.issueDate
                                    ? formatIssueDate(metadata.issueDate)
                                    : 'Unknown date'}
                            </span>
                        </div>
                    </div>
                    {credential.expires_at && (
                        <div className="text-sm text-muted-foreground">
                            Valid through {formatValidThrough(credential.expires_at)} (UTC)
                        </div>
                    )}
                    {staffSigner(credential) && (
                        <div className="text-sm text-muted-foreground">
                            <span className="font-medium">Issued by:</span>{' '}
                            {credential.issued_by_name ?? (
                                <span className="font-mono text-xs break-all">{staffSigner(credential)}</span>
                            )}
                        </div>
                    )}
                    <div className="text-xs text-muted-foreground font-mono">Token ID: {credential.token_id || 'Pending'}</div>
                    {credential.document_sha256 && (
                        <CredentialDocumentCheck
                            loadUrl={() => getCredentialDocumentUrl(credential.id)}
                            sha256={credential.document_sha256}
                            tokenId={credential.token_id}
                            anchored={false}
                        />
                    )}
                </div>
                <div className="flex flex-wrap gap-2 sm:flex-col sm:items-end">
                    {blockchainUrl && (
                        <a href={blockchainUrl} target="_blank" rel="noopener noreferrer">
                            <Button variant="outline" size="sm">
                                <ExternalLink className="h-4 w-4 mr-1" />View on Stellar
                            </Button>
                        </a>
                    )}
                    {!credential.revoked && (
                        <Button variant="outline" size="sm" className="border-destructive/40 text-destructive hover:bg-destructive/8" onClick={() => onRevoke(credential)}>
                            <XCircle className="h-4 w-4 mr-1" />Revoke
                        </Button>
                    )}
                </div>
            </div>
        </div>
    );
}