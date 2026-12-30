'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
    ArrowLeft,
    Building2,
    Check,
    Copy,
    FileText,
    History,
    Pencil,
    KeyRound,
    Mail,
    ShieldAlert,
    ShieldCheck,
    StickyNote,
    Globe,
    UserCheck,
    UserMinus,
    UserPlus,
    Users,
    Wallet,
} from 'lucide-react';
import { toast } from 'sonner';
import { ConsolePage } from '@/components/console/ConsoleShell';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from '@/components/ui/dialog';
import { AuditEntryList } from '@/components/admin/AuditEntryList';
import { EditInstitutionDialog } from '@/components/admin/EditInstitutionDialog';
import { IssuingRightsCard } from '@/components/admin/IssuingRightsCard';
import { OwnerActionDialog } from '@/components/admin/OwnerActionDialog';
import { ResetTwoStepDialog } from '@/components/admin/ResetTwoStepDialog';
import type { InstitutionMemberView } from '@/lib/institutionMembers';
import { platformRevokeCredential } from '@/lib/contracts';
import { captureException } from '@/lib/debug';
import { getExplorerTxUrl } from '@/lib/stellar';
import { CONTINUITY_LABELS, continuityBadgeClass } from '@/lib/institutionContinuity';
import {
    adminFetch,
    formatDate,
    statusBadgeClass,
    type AdminAuditLog,
    type AdminInstitutionCredential,
    type AdminInstitutionSummary,
} from '@/lib/adminApi';

interface DetailResponse {
    institution: AdminInstitutionSummary;
    auditLogs?: AdminAuditLog[];
    credentials: AdminInstitutionCredential[];
}

/** How many audit entries and credentials the detail route returns. */
const AUDIT_LIMIT = 20;
const CREDENTIAL_LIMIT = 50;

function DetailRow({
    icon: Icon,
    label,
    children,
}: {
    icon: typeof Mail;
    label: string;
    children: React.ReactNode;
}) {
    return (
        <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-muted-foreground">
                <Icon className="h-4 w-4" />
            </span>
            <div className="min-w-0">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    {label}
                </p>
                <div className="mt-1 break-all text-sm text-foreground">{children}</div>
            </div>
        </div>
    );
}

function InstitutionDetailContent() {
    const params = useParams<{ id: string }>();
    const institutionId = params?.id;

    const [data, setData] = useState<DetailResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    // Fallback Link Generation State
    const [generatingLink, setGeneratingLink] = useState(false);
    const [generatedLink, setGeneratedLink] = useState<{
        url: string;
        type: string;
        expiresInHours: number;
    } | null>(null);
    const [copiedLink, setCopiedLink] = useState(false);

    const [editing, setEditing] = useState(false);
    const [resettingMember, setResettingMember] = useState<InstitutionMemberView | null>(null);
    const [revoking, setRevoking] = useState<AdminInstitutionCredential | null>(null);

    // POC Handover Dialog & Form State
    const [handoverOpen, setHandoverOpen] = useState(false);
    const [handoverSubmitting, setHandoverSubmitting] = useState(false);
    const [handoverForm, setHandoverForm] = useState({
        newPocName: '',
        newPocEmail: '',
        requesterEmail: '',
        verificationMethod: '',
        notes: '',
    });

    const load = useCallback(async (silent = false) => {
        if (!institutionId) return;

        try {
            // After an action the page updates in place instead of blanking.
            if (!silent) setLoading(true);
            const response = await adminFetch<DetailResponse>(
                `/api/admin/institutions/${institutionId}`,
            );
            setData(response);
            setError('');
        } catch (err) {
            captureException(err, { context: 'adminInstitutionDetail' });
            const message = err instanceof Error ? err.message : 'Failed to load institution';
            // The page shows a first-load failure itself.
            if (silent) toast.error(message);
            else setError(message);
        } finally {
            setLoading(false);
        }
    }, [institutionId]);

    useEffect(() => {
        load();
    }, [load]);

    const handleGenerateLink = async (type: 'recovery' | 'invite') => {
        if (!institutionId) return;

        try {
            setGeneratingLink(true);
            setCopiedLink(false);

            const result = await adminFetch<{
                success: boolean;
                link: string;
                type: string;
                expiresInHours: number;
                message: string;
            }>(`/api/admin/institutions/${institutionId}/recovery-link`, {
                method: 'POST',
                body: JSON.stringify({ type }),
            });

            setGeneratedLink({
                url: result.link,
                type: result.type,
                expiresInHours: result.expiresInHours,
            });

            toast.success(result.message || 'Direct access link generated successfully');
            load(true);
        } catch (err) {
            captureException(err, { context: 'generateRecoveryLink' });
            const message = err instanceof Error ? err.message : 'Failed to generate link';
            toast.error(message);
        } finally {
            setGeneratingLink(false);
        }
    };

    const handleCopyLink = async () => {
        if (!generatedLink?.url) return;
        try {
            await navigator.clipboard.writeText(generatedLink.url);
            setCopiedLink(true);
            toast.success('Link copied to clipboard');
            setTimeout(() => setCopiedLink(false), 3000);
        } catch {
            toast.error('Failed to copy link to clipboard');
        }
    };

    const handlePocHandoverSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!institutionId) return;

        if (!handoverForm.newPocName.trim() || !handoverForm.newPocEmail.trim()) {
            toast.error("Enter the new contact's name and email");
            return;
        }

        if (!handoverForm.requesterEmail.trim()) {
            toast.error('Enter who asked for the handover');
            return;
        }

        try {
            setHandoverSubmitting(true);

            const result = await adminFetch<{
                success: boolean;
                message: string;
                inviteLink?: string;
            }>(`/api/admin/institutions/${institutionId}/poc-handover`, {
                method: 'POST',
                body: JSON.stringify(handoverForm),
            });

            toast.success(result.message || 'Handover complete');
            setHandoverOpen(false);

            if (result.inviteLink) {
                setGeneratedLink({
                    url: result.inviteLink,
                    type: 'sign-in',
                    expiresInHours: 24,
                });
            }

            // Reset form and reload institution data
            setHandoverForm({
                newPocName: '',
                newPocEmail: '',
                requesterEmail: '',
                verificationMethod: '',
                notes: '',
            });

            await load(true);
        } catch (err) {
            captureException(err, { context: 'adminPocHandoverSubmit' });
            const message = err instanceof Error ? err.message : 'Failed to hand over';
            toast.error(message);
        } finally {
            setHandoverSubmitting(false);
        }
    };

    const institution = data?.institution;
    const poc = institution?.poc;
    const auditLogs = data?.auditLogs ?? [];

    return (
        <ConsolePage
            title={institution?.name ?? 'Institution'}
            subtitle={institution?.email ?? 'Institution details'}
            actions={
                <div className="flex items-center gap-2">
                    <Button asChild variant="outline" size="sm">
                        <Link href="/admin/institutions">
                            <ArrowLeft className="h-4 w-4" />
                            All institutions
                        </Link>
                    </Button>
                    {institution && (
                        <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
                            <Pencil className="h-4 w-4" />
                            Edit details
                        </Button>
                    )}
                </div>
            }
        >
            {loading ? (
                <div className="space-y-4">
                    <Card className="gap-0 p-6">
                        <Skeleton className="h-5 w-40" />
                        <Skeleton className="mt-4 h-4 w-72" />
                        <Skeleton className="mt-2 h-4 w-56" />
                    </Card>
                    <Card className="gap-0 p-6">
                        <Skeleton className="h-5 w-32" />
                        <Skeleton className="mt-4 h-4 w-full" />
                    </Card>
                </div>
            ) : error || !institution ? (
                <Card className="gap-0 border-destructive/25 bg-destructive/8 p-6">
                    <p className="text-sm font-semibold text-destructive">
                        {error || 'Institution not found'}
                    </p>
                    <div className="mt-4 flex gap-2">
                        <Button variant="outline" size="sm" onClick={() => load()}>
                            Try again
                        </Button>
                        <Button asChild variant="ghost" size="sm">
                            <Link href="/admin/institutions">Back to list</Link>
                        </Button>
                    </div>
                </Card>
            ) : (
                <div className="space-y-6">
                    {/* Institution Overview */}
                    <Card className="gap-0 p-6">
                        <div className="mb-6 flex flex-wrap items-center gap-3">
                            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                                <Building2 className="h-5 w-5" />
                            </span>
                            <div className="min-w-0 flex-1">
                                <h2 className="truncate text-lg font-bold text-foreground">
                                    {institution.name}
                                </h2>
                                <p className="text-sm text-muted-foreground">
                                    Registered {formatDate(institution.createdAt)}
                                </p>
                            </div>
                            <span
                                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${statusBadgeClass(institution.status)}`}
                            >
                                {institution.status}
                            </span>
                        </div>

                        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                            <DetailRow icon={Mail} label="Contact email">
                                {institution.email}
                            </DetailRow>
                            <DetailRow icon={Wallet} label="Wallet address">
                                {institution.walletAddress ? (
                                    <span className="font-mono text-xs">
                                        {institution.walletAddress}
                                    </span>
                                ) : (
                                    <span className="text-warning">Not linked</span>
                                )}
                            </DetailRow>
                            <DetailRow icon={Globe} label="Country or region">
                                {institution.country ?? (
                                    <span className="text-muted-foreground">Not recorded</span>
                                )}
                            </DetailRow>
                            <DetailRow icon={ShieldCheck} label="Accreditation">
                                {institution.accreditationRef ?? (
                                    <span className="text-muted-foreground">Not recorded</span>
                                )}
                            </DetailRow>
                            {institution.authorizationTxHash && (
                                <DetailRow icon={FileText} label="Authorization transaction">
                                    <a
                                        href={getExplorerTxUrl(institution.authorizationTxHash)}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="font-mono text-xs text-primary hover:underline"
                                    >
                                        {institution.authorizationTxHash}
                                    </a>
                                </DetailRow>
                            )}
                            {institution.internalNotes && (
                                <DetailRow icon={StickyNote} label="Internal notes">
                                    <span className="break-words whitespace-pre-wrap">
                                        {institution.internalNotes}
                                    </span>
                                </DetailRow>
                            )}
                        </div>
                    </Card>

                    <IssuingRightsCard institution={institution} onChanged={() => load(true)} />

                    {/* POC & Account Recovery Management Card */}
                    <Card className="gap-0 p-6">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border pb-5 mb-5">
                            <div className="flex items-center gap-3">
                                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                                    <UserCheck className="h-5 w-5" />
                                </span>
                                <div>
                                    <h3 className="text-base font-semibold text-foreground">
                                        Contact person
                                    </h3>
                                    <p className="text-xs text-muted-foreground">
                                        Who runs this institution&apos;s account, and how they get in
                                    </p>
                                </div>
                            </div>

                            {/* POC Handover Modal Button */}
                            <Dialog open={handoverOpen} onOpenChange={setHandoverOpen}>
                                <DialogTrigger asChild>
                                    <Button variant="outline" size="sm" className="gap-1.5">
                                        <Users className="h-4 w-4" />
                                        Hand over to someone else
                                    </Button>
                                </DialogTrigger>
                                <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
                                    <DialogHeader>
                                        <DialogTitle className="flex items-center gap-2">
                                            <ShieldAlert className="h-5 w-5 text-warning" />
                                            Hand over to a new contact
                                        </DialogTitle>
                                        <DialogDescription>
                                            The new contact gets access and the current one loses it.
                                            Confirm the request is genuine first: this gives
                                            control of the institution to someone else.
                                        </DialogDescription>
                                    </DialogHeader>

                                    <form onSubmit={handlePocHandoverSubmit} className="space-y-4 py-2">
                                        <div className="space-y-1.5">
                                            <Label htmlFor="requesterEmail">Who asked for this (email)</Label>
                                            <Input
                                                id="requesterEmail"
                                                type="email"
                                                placeholder="registrar@university.edu"
                                                value={handoverForm.requesterEmail}
                                                onChange={(e) =>
                                                    setHandoverForm((f) => ({
                                                        ...f,
                                                        requesterEmail: e.target.value,
                                                    }))
                                                }
                                                required
                                            />
                                            <p className="text-[11px] text-muted-foreground">
                                                Kept in the activity log.
                                            </p>
                                        </div>

                                        <div className="space-y-1.5">
                                            <Label htmlFor="verificationMethod">
                                                How you checked their identity
                                            </Label>
                                            <Input
                                                id="verificationMethod"
                                                placeholder="Called the registrar on the published number"
                                                value={handoverForm.verificationMethod}
                                                onChange={(e) =>
                                                    setHandoverForm((f) => ({
                                                        ...f,
                                                        verificationMethod: e.target.value,
                                                    }))
                                                }
                                                required
                                            />
                                        </div>

                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                            <div className="space-y-1.5">
                                                <Label htmlFor="newPocName">New contact&apos;s name</Label>
                                                <Input
                                                    id="newPocName"
                                                    placeholder="Dr. Jane Smith"
                                                    value={handoverForm.newPocName}
                                                    onChange={(e) =>
                                                        setHandoverForm((f) => ({
                                                            ...f,
                                                            newPocName: e.target.value,
                                                        }))
                                                    }
                                                    required
                                                />
                                            </div>

                                            <div className="space-y-1.5">
                                                <Label htmlFor="newPocEmail">New contact&apos;s email</Label>
                                                <Input
                                                    id="newPocEmail"
                                                    type="email"
                                                    placeholder="jane.smith@institution.edu"
                                                    value={handoverForm.newPocEmail}
                                                    onChange={(e) =>
                                                        setHandoverForm((f) => ({
                                                            ...f,
                                                            newPocEmail: e.target.value,
                                                        }))
                                                    }
                                                    required
                                                />
                                            </div>
                                        </div>

                                        <div className="space-y-1.5">
                                            <Label htmlFor="notes">Notes (optional)</Label>
                                            <Input
                                                id="notes"
                                                placeholder="Ticket number or anything worth recording"
                                                value={handoverForm.notes}
                                                onChange={(e) =>
                                                    setHandoverForm((f) => ({
                                                        ...f,
                                                        notes: e.target.value,
                                                    }))
                                                }
                                            />
                                        </div>

                                        <DialogFooter className="gap-2 pt-2">
                                            <Button
                                                type="button"
                                                variant="outline"
                                                onClick={() => setHandoverOpen(false)}
                                                disabled={handoverSubmitting}
                                            >
                                                Cancel
                                            </Button>
                                            <Button type="submit" disabled={handoverSubmitting}>
                                                {handoverSubmitting ? 'Handing over…' : 'Hand over'}
                                            </Button>
                                        </DialogFooter>
                                    </form>
                                </DialogContent>
                            </Dialog>
                        </div>

                        {/* POC Info & Direct Link Action Buttons */}
                        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                            {/* Current POC State */}
                            <div className="rounded-xl border border-border bg-secondary/20 p-4 space-y-2">
                                <div className="flex items-center justify-between">
                                    <span className="text-xs uppercase font-medium text-muted-foreground">
                                        Current contact
                                    </span>
                                    {!poc || poc.status === 'invited' ? (
                                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-warning bg-warning/12 px-2 py-0.5 rounded-full">
                                            {poc ? 'Invited' : 'Nobody'}
                                        </span>
                                    ) : poc.isActive ? (
                                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-success bg-success/10 px-2 py-0.5 rounded-full">
                                            <ShieldCheck className="h-3 w-3" /> Active
                                        </span>
                                    ) : (
                                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-destructive bg-destructive/10 px-2 py-0.5 rounded-full">
                                            <UserMinus className="h-3 w-3" /> Deactivated
                                        </span>
                                    )}
                                </div>
                                <p className="font-semibold text-sm text-foreground">
                                    {poc ? poc.fullName || 'Name not recorded' : 'No contact has access'}
                                </p>
                                {poc && (
                                    <p className="text-xs text-muted-foreground break-all">
                                        {poc.email ?? institution.email}
                                    </p>
                                )}
                                {poc?.status === 'invited' && (
                                    <p className="text-xs text-muted-foreground">
                                        Has not accepted the invitation yet.
                                    </p>
                                )}
                                {poc?.deactivatedReason && (
                                    <p className="text-xs text-destructive/90 bg-destructive/5 p-2 rounded border border-destructive/20 mt-2">
                                        {poc.deactivatedReason}
                                    </p>
                                )}
                            </div>

                            {/* Direct Access Fallback Links */}
                            <div className="lg:col-span-2 rounded-xl border border-border bg-secondary/10 p-4 space-y-3">
                                <div>
                                    <h4 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                                        <KeyRound className="h-4 w-4 text-primary" />
                                        Access link
                                    </h4>
                                    <p className="text-xs text-muted-foreground mt-0.5">
                                        {!poc
                                            ? 'Hand over to a new contact to give someone access.'
                                            : poc.status === 'invited'
                                              ? 'Create a new invitation link and send it to the contact yourself. It replaces the earlier one.'
                                              : 'If the contact is locked out, create a password reset link and send it to them yourself. Check it is really them first.'}
                                    </p>
                                </div>

                                <div className="flex flex-wrap gap-2 pt-1">
                                    {poc && (
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            onClick={() =>
                                                handleGenerateLink(
                                                    poc.status === 'invited' ? 'invite' : 'recovery',
                                                )
                                            }
                                            disabled={generatingLink}
                                        >
                                            {poc.status === 'invited' ? (
                                                <UserPlus className="h-3.5 w-3.5" />
                                            ) : (
                                                <KeyRound className="h-3.5 w-3.5" />
                                            )}
                                            {generatingLink
                                                ? 'Creating…'
                                                : poc.status === 'invited'
                                                  ? 'Create invitation link'
                                                  : 'Create password reset link'}
                                        </Button>
                                    )}
                                </div>

                                {/* Generated Link Display Box */}
                                {generatedLink && (
                                    <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-2 mt-3 animate-in fade-in">
                                        <div className="flex items-center justify-between text-xs">
                                            <span className="font-semibold text-primary">
                                                {generatedLink.type === 'invite'
                                                    ? 'Invitation link'
                                                    : generatedLink.type === 'recovery'
                                                      ? 'Password reset link'
                                                      : 'Access link for the new contact'}
                                                {' · '}works once, for {generatedLink.expiresInHours} hours
                                            </span>
                                        </div>

                                        <div className="flex items-center gap-2">
                                            <Input
                                                readOnly
                                                aria-label="Access link"
                                                value={generatedLink.url}
                                                className="font-mono text-xs bg-background h-8"
                                            />
                                            <Button
                                                variant="secondary"
                                                size="sm"
                                                onClick={handleCopyLink}
                                                className="shrink-0 h-8 gap-1.5"
                                            >
                                                {copiedLink ? (
                                                    <>
                                                        <Check className="h-3.5 w-3.5 text-success" />
                                                        Copied
                                                    </>
                                                ) : (
                                                    <>
                                                        <Copy className="h-3.5 w-3.5" />
                                                        Copy link
                                                    </>
                                                )}
                                            </Button>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                    </Card>

                    {/* Team & continuity (Issue #307): who else could act if the POC cannot */}
                    {institution.continuity && (
                        <Card className="gap-0 overflow-hidden py-0">
                            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-6 py-4">
                                <div className="flex items-center gap-2">
                                    <Users className="h-4 w-4 text-muted-foreground" />
                                    <h3 className="text-base font-semibold text-foreground">Team</h3>
                                </div>
                                <span
                                    className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${continuityBadgeClass(institution.continuity.level)}`}
                                >
                                    {CONTINUITY_LABELS[institution.continuity.level]}
                                </span>
                            </div>
                            {(institution.members ?? []).length === 0 ? (
                                <p className="px-6 py-4 text-sm text-muted-foreground">
                                    No active members or pending invitations. Hand over to a new contact to add one.
                                </p>
                            ) : (
                                <ul className="divide-y divide-border">
                                    {(institution.members ?? []).map((member) => (
                                        <li
                                            key={member.id}
                                            className="flex flex-wrap items-center justify-between gap-2 px-6 py-3 text-sm"
                                        >
                                            <span className="min-w-0">
                                                <span className="block truncate font-semibold text-foreground">
                                                    {member.name ?? member.email ?? 'Unnamed member'}
                                                </span>
                                                {member.email && (
                                                    <span className="block truncate text-xs text-muted-foreground">
                                                        {member.email}
                                                    </span>
                                                )}
                                            </span>
                                            <span className="flex flex-wrap items-center gap-3">
                                                <span className="text-xs capitalize text-muted-foreground">
                                                    {member.role} ·{' '}
                                                    {member.status === 'active'
                                                        ? `joined ${formatDate(member.acceptedAt)}`
                                                        : member.status === 'expired'
                                                          ? 'invitation expired'
                                                          : `invited, expires ${formatDate(member.inviteExpiresAt)}`}
                                                </span>
                                                {member.status === 'active' && (
                                                    <Button
                                                        size="sm"
                                                        variant="outline"
                                                        onClick={() => setResettingMember(member)}
                                                        aria-label={`Reset two-step login for ${member.name ?? member.email ?? 'this member'}`}
                                                    >
                                                        Reset two-step login
                                                    </Button>
                                                )}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </Card>
                    )}

                    {resettingMember && (
                        <ResetTwoStepDialog
                            institutionId={institution.id}
                            member={resettingMember}
                            onClose={() => setResettingMember(null)}
                            onDone={() => {
                                setResettingMember(null);
                                void load(true);
                            }}
                        />
                    )}

                    <Card className="gap-0 overflow-hidden py-0">
                        <div className="flex items-center justify-between gap-3 border-b border-border px-6 py-4">
                            <div className="flex items-center gap-2">
                                <History className="h-4 w-4 text-muted-foreground" />
                                <h3 className="text-base font-semibold text-foreground">Activity</h3>
                            </div>
                            {auditLogs.length === AUDIT_LIMIT && (
                                <span className="text-xs text-muted-foreground">
                                    Latest {AUDIT_LIMIT}
                                </span>
                            )}
                        </div>
                        {auditLogs.length === 0 ? (
                            <p className="px-6 py-8 text-center text-sm text-muted-foreground">
                                Nothing has been recorded for this institution yet.
                            </p>
                        ) : (
                            <AuditEntryList entries={auditLogs} />
                        )}
                    </Card>

                    {/* Credentials List Card */}
                    <Card className="gap-0 overflow-hidden py-0">
                        <div className="flex items-center justify-between gap-3 border-b border-border px-6 py-4">
                            <h3 className="text-base font-semibold text-foreground">
                                Credentials issued
                            </h3>
                            <span className="text-sm text-muted-foreground">
                                {institution.credentialCount} total ·{' '}
                                {institution.activeCredentialCount} active
                                {institution.credentialCount > CREDENTIAL_LIMIT &&
                                    ` · latest ${CREDENTIAL_LIMIT} shown`}
                            </span>
                        </div>

                        {data.credentials.length === 0 ? (
                            <div className="px-6 py-10 text-center">
                                <p className="text-sm text-muted-foreground">
                                    This institution has not issued any credentials yet.
                                </p>
                            </div>
                        ) : (
                            <div className="overflow-x-auto">
                                <table className="w-full text-left text-sm">
                                    <thead className="border-b border-border bg-secondary/40">
                                        <tr className="text-xs uppercase tracking-wide text-muted-foreground">
                                            <th className="px-6 py-3 font-semibold">Token</th>
                                            <th className="px-6 py-3 font-semibold">Degree</th>
                                            <th className="px-6 py-3 font-semibold">Issued</th>
                                            <th className="px-6 py-3 font-semibold">Status</th>
                                            <th className="px-6 py-3">
                                                <span className="sr-only">Actions</span>
                                            </th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-border">
                                        {data.credentials.map((credential) => (
                                            <tr key={credential.id}>
                                                <td className="px-6 py-3 font-mono text-xs text-foreground">
                                                    {credential.tokenId}
                                                </td>
                                                <td className="px-6 py-3 text-foreground">
                                                    {credential.degree ?? '—'}
                                                </td>
                                                <td className="px-6 py-3 text-muted-foreground">
                                                    {formatDate(credential.issuedAt)}
                                                </td>
                                                <td className="px-6 py-3">
                                                    {credential.revoked ? (
                                                        <span className="font-semibold text-destructive">
                                                            Revoked
                                                        </span>
                                                    ) : (
                                                        <span className="font-semibold text-success">
                                                            Active
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="px-6 py-2 text-right">
                                                    {!credential.revoked && (
                                                        <Button
                                                            variant="ghost"
                                                            size="sm"
                                                            className="text-destructive"
                                                            aria-label={`Revoke token ${credential.tokenId}`}
                                                            onClick={() => setRevoking(credential)}
                                                        >
                                                            Revoke
                                                        </Button>
                                                    )}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </Card>
                    {editing && (
                        <EditInstitutionDialog
                            institution={institution}
                            onClose={() => setEditing(false)}
                            onSaved={() => load(true)}
                        />
                    )}
                    <OwnerActionDialog
                        open={revoking !== null}
                        onOpenChange={(open) => !open && setRevoking(null)}
                        title={`Revoke token ${revoking?.tokenId ?? ''}?`}
                        description={`${revoking?.degree ?? 'This credential'}, issued by ${institution.name} on ${formatDate(revoking?.issuedAt ?? null)}. Prefer asking the institution to revoke it; use this when they cannot or will not.`}
                        consequences={[
                            'This is permanent. Nobody can undo it.',
                            'Anyone checking the credential will see that the platform revoked it.',
                        ]}
                        confirmLabel="Revoke permanently"
                        destructive
                        sign={(signer) => platformRevokeCredential(signer, revoking!.tokenId)}
                        record={async (transactionHash, reason) => {
                            await adminFetch(`/api/admin/credentials/${revoking!.id}/revoke`, {
                                method: 'POST',
                                body: JSON.stringify({ transactionHash, reason }),
                            });
                        }}
                        successMessage="Credential revoked"
                        onDone={() => load(true)}
                    />
                </div>
            )}
        </ConsolePage>
    );
}

export default function AdminInstitutionDetailPage() {
    return (
            <InstitutionDetailContent />
    );
}
