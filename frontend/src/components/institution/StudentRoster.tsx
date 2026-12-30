'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
    Download,
    Mail,
    Pencil,
    Plus,
    RefreshCw,
    Search,
    Upload,
    UserMinus,
    Users,
} from 'lucide-react';
import { toast } from 'sonner';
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
} from '@/components/ui/dialog';
import { captureException } from '@/lib/debug';
import type { InstitutionStudent } from '@/lib/institutionStudent';
import {
    downloadStudentCsvTemplate,
    parseStudentCsv,
    validateStudentRows,
    type CsvStudentRow,
} from '@/lib/studentRosterImport';

type Student = InstitutionStudent;

/** Calls an institution API route; the Supabase session cookie carries auth. */
async function institutionFetch<T>(path: string, options?: RequestInit): Promise<T> {
    const headers = new Headers(options?.headers);
    if (options?.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
    }

    const response = await fetch(path, { ...options, headers, credentials: 'same-origin' });
    const payload = await response.json().catch(() => null);

    if (!response.ok || !payload?.success) {
        throw new Error(payload?.error || 'Request failed');
    }

    return payload as T;
}

function inviteHasExpired(student: Student) {
    return (
        student.status === 'invited' &&
        Boolean(student.inviteExpiresAt) &&
        new Date(student.inviteExpiresAt!).getTime() < Date.now()
    );
}

/** What to tell staff once a student has been invited. */
function inviteMessage(email: string, outcome: 'emailed' | 'linked') {
    return outcome === 'linked'
        ? `${email} already has an Acredia account. It is now linked to your institution.`
        : `Invitation emailed to ${email}`;
}

function StatusBadge({ student }: { student: Student }) {
    const { label, className } =
        student.status === 'deactivated'
            ? { label: 'Deactivated', className: 'bg-destructive/12 text-destructive border-destructive/25' }
            : student.status === 'active' && student.hasAccount
              ? { label: 'Active', className: 'bg-success/12 text-success border-success/25' }
              : student.status === 'active'
                ? // They deleted their account; their record and credentials stay.
                  { label: 'No account', className: 'bg-secondary text-muted-foreground border-border' }
              : inviteHasExpired(student)
                ? { label: 'Invitation expired', className: 'bg-warning/12 text-warning border-warning/25' }
                : { label: student.invitedAt ? 'Invited' : 'Not invited', className: 'bg-info/12 text-info border-info/25' };

    return (
        <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${className}`}
        >
            {label}
        </span>
    );
}

const EMPTY_FORM = { name: '', email: '', studentRef: '', walletAddress: '' };

export function StudentRoster() {
    const [students, setStudents] = useState<Student[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState('');
    const [query, setQuery] = useState('');

    const [addOpen, setAddOpen] = useState(false);
    const [form, setForm] = useState(EMPTY_FORM);
    const [submitting, setSubmitting] = useState(false);
    const [formError, setFormError] = useState('');

    const [importOpen, setImportOpen] = useState(false);
    const [importRows, setImportRows] = useState<CsvStudentRow[]>([]);
    const [importErrors, setImportErrors] = useState<string[]>([]);
    const [rowErrors, setRowErrors] = useState<Array<{ row: CsvStudentRow; errors: string[] }>>([]);
    const [importing, setImporting] = useState(false);
    const [importReport, setImportReport] = useState<{
        created: number;
        rejected: Array<{ email: string; error: string }>;
    } | null>(null);

    const [editing, setEditing] = useState<Student | null>(null);
    const [editForm, setEditForm] = useState({ name: '', studentRef: '', walletAddress: '' });

    const [notInvited, setNotInvited] = useState(0);
    const [invitingId, setInvitingId] = useState<string | null>(null);
    /** How many have been invited so far, while inviting everyone. */
    const [bulkInvited, setBulkInvited] = useState<number | null>(null);
    const [inviteReport, setInviteReport] = useState<{
        invited: number;
        failed: Array<{ email: string; error: string }>;
        stopped?: string;
    } | null>(null);

    const load = useCallback(
        async (silent = false) => {
            try {
                if (silent) setRefreshing(true);
                else setLoading(true);

                const params = new URLSearchParams();
                if (query.trim()) params.set('search', query.trim());

                const data = await institutionFetch<{ students: Student[]; notInvited: number }>(
                    `/api/institution/students?${params.toString()}`,
                );
                setStudents(data.students);
                setNotInvited(data.notInvited);
                setError('');
            } catch (err) {
                captureException(err, { context: 'studentRosterLoad' });
                const message = err instanceof Error ? err.message : 'Failed to load students';
                setError(message);
                if (!silent) toast.error(message);
            } finally {
                setLoading(false);
                setRefreshing(false);
            }
        },
        [query],
    );

    useEffect(() => {
        // Debounced so typing in the search box does not fire a request per key.
        const timer = setTimeout(() => load(), 300);
        return () => clearTimeout(timer);
    }, [load]);

    const validRowCount = useMemo(
        () => rowErrors.filter((entry) => entry.errors.length === 0).length,
        [rowErrors],
    );

    const handleAdd = async (event: React.FormEvent) => {
        event.preventDefault();
        setFormError('');
        setSubmitting(true);

        try {
            const { created, rejected } = await institutionFetch<{
                created: Student[];
                rejected: Array<{ email: string; error: string }>;
            }>('/api/institution/students', {
                method: 'POST',
                body: JSON.stringify({
                    students: [
                        {
                            name: form.name.trim(),
                            email: form.email.trim(),
                            studentRef: form.studentRef.trim() || undefined,
                            walletAddress: form.walletAddress.trim() || undefined,
                        },
                    ],
                }),
            });

            if (!created[0]) throw new Error(rejected[0]?.error ?? 'Failed to add student');

            setForm(EMPTY_FORM);
            setAddOpen(false);
            await handleInvite(created[0], `${created[0].name} was added, but not invited. `);
        } catch (err) {
            const message = err instanceof Error ? err.message : 'Failed to add student';
            setFormError(message);
        } finally {
            setSubmitting(false);
        }
    };

    const handleFile = async (file: File) => {
        const text = await file.text();
        const { rows, parseErrors } = parseStudentCsv(text);

        setImportErrors(parseErrors);
        setImportRows(rows);
        setRowErrors(validateStudentRows(rows));
        setImportReport(null);
    };

    const handleImport = async () => {
        const valid = rowErrors.filter((entry) => entry.errors.length === 0).map((entry) => entry.row);

        if (valid.length === 0) {
            toast.error('No valid rows to import.');
            return;
        }

        setImporting(true);

        try {
            const data = await institutionFetch<{
                summary: { created: number };
                rejected: Array<{ email: string; error: string }>;
            }>('/api/institution/students', {
                method: 'POST',
                body: JSON.stringify({
                    students: valid.map((row) => ({
                        name: row.name,
                        email: row.email,
                        studentRef: row.studentRef,
                        walletAddress: row.walletAddress,
                    })),
                }),
            });

            setImportReport({ created: data.summary.created, rejected: data.rejected });
            toast.success(`Imported ${data.summary.created} ${data.summary.created === 1 ? 'student' : 'students'}`);
            load(true);
        } catch (err) {
            const message = err instanceof Error ? err.message : 'Import failed';
            toast.error(message);
        } finally {
            setImporting(false);
        }
    };

    const handleSaveEdit = async (event: React.FormEvent) => {
        event.preventDefault();
        if (!editing) return;

        setSubmitting(true);

        try {
            await institutionFetch(`/api/institution/students/${editing.id}`, {
                method: 'PATCH',
                body: JSON.stringify({
                    name: editForm.name.trim(),
                    studentRef: editForm.studentRef.trim() || null,
                    walletAddress: editForm.walletAddress.trim() || null,
                }),
            });

            toast.success('Student updated');
            setEditing(null);
            load(true);
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Failed to update student');
        } finally {
            setSubmitting(false);
        }
    };

    const handleToggleStatus = async (student: Student) => {
        const deactivating = student.status !== 'deactivated';

        try {
            await institutionFetch(`/api/institution/students/${student.id}`, {
                method: 'PATCH',
                body: JSON.stringify({ status: deactivating ? 'deactivated' : 'active' }),
            });

            toast.success(
                deactivating
                    ? 'Student deactivated. They keep the credentials you already issued.'
                    : 'Student reactivated',
            );
            load(true);
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Failed to update student');
        }
    };

    const handleInvite = async (student: Student, failurePrefix = '') => {
        setInvitingId(student.id);
        try {
            const data = await institutionFetch<{ email: string; outcome: 'emailed' | 'linked' }>(
                `/api/institution/students/${student.id}/invite`,
                { method: 'POST' },
            );
            toast.success(inviteMessage(data.email, data.outcome));
        } catch (err) {
            toast.error(
                failurePrefix + (err instanceof Error ? err.message : 'Failed to send the invitation'),
            );
        } finally {
            setInvitingId(null);
            load(true);
        }
    };

    const handleInviteAll = async () => {
        let invited = 0;
        const failed: Array<{ email: string; error: string }> = [];
        let after: string | null = null;
        let stopped: string | undefined;
        setBulkInvited(0);

        try {
            do {
                const data: {
                    invited: number;
                    failed: Array<{ email: string; error: string }>;
                    next: string | null;
                    stopped?: string;
                } = await institutionFetch('/api/institution/students/invitations', {
                    method: 'POST',
                    body: JSON.stringify(after ? { after } : {}),
                });
                invited += data.invited;
                failed.push(...data.failed);
                after = data.next;
                stopped = data.stopped;
                setBulkInvited(invited);
            } while (after);
        } catch (err) {
            stopped = err instanceof Error ? err.message : 'Failed to send the invitations';
        }

        setBulkInvited(null);
        setInviteReport({ invited, failed, stopped });
        load(true);
    };

    return (
        <div className="space-y-6">
            <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder="Search by name, email, student ID, or wallet"
                        className="pl-9"
                        aria-label="Search students"
                    />
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={() => load(true)}
                        disabled={refreshing || loading}
                    >
                        <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
                        Refresh
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => setImportOpen(true)}>
                        <Upload className="h-4 w-4" />
                        Import CSV
                    </Button>
                    <Button size="sm" onClick={() => setAddOpen(true)}>
                        <Plus className="h-4 w-4" />
                        Add student
                    </Button>
                </div>
            </Card>

            {(notInvited > 0 || bulkInvited !== null) && (
                <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-sm text-foreground" role="status">
                        {bulkInvited !== null
                            ? `Sending invitations: ${bulkInvited} sent so far. Keep this page open.`
                            : `${notInvited} ${notInvited === 1 ? 'student has' : 'students have'} not been invited yet.`}
                    </p>
                    <Button
                        size="sm"
                        variant="outline"
                        onClick={handleInviteAll}
                        disabled={bulkInvited !== null || invitingId !== null}
                    >
                        <Mail className="h-4 w-4" />
                        {bulkInvited !== null ? 'Sending…' : 'Email invitations'}
                    </Button>
                </Card>
            )}

            {inviteReport && (
                <Card className="gap-0 p-4 text-sm" role="status">
                    <div className="flex items-start justify-between gap-3">
                        <p className="font-semibold text-foreground">
                            {inviteReport.invited}{' '}
                            {inviteReport.invited === 1 ? 'student' : 'students'} invited.
                        </p>
                        <Button variant="ghost" size="sm" onClick={() => setInviteReport(null)}>
                            Dismiss
                        </Button>
                    </div>
                    {inviteReport.stopped && (
                        <p className="mt-1 text-destructive">{inviteReport.stopped}</p>
                    )}
                    {inviteReport.failed.length > 0 && (
                        <>
                            <p className="mt-2 text-muted-foreground">
                                {inviteReport.failed.length} could not be invited:
                            </p>
                            <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                                {inviteReport.failed.map((entry) => (
                                    <li key={entry.email}>
                                        {entry.email}: {entry.error}
                                    </li>
                                ))}
                            </ul>
                        </>
                    )}
                </Card>
            )}

            {loading ? (
                <Card className="space-y-3 p-6">
                    <Skeleton className="h-5 w-48" />
                    <Skeleton className="h-4 w-64" />
                    <Skeleton className="h-32 w-full" />
                </Card>
            ) : error ? (
                <Card className="border-destructive/25 bg-destructive/8 p-6">
                    <p className="text-sm font-semibold text-destructive">{error}</p>
                    <Button variant="outline" size="sm" className="mt-4" onClick={() => load()}>
                        Try again
                    </Button>
                </Card>
            ) : students.length === 0 ? (
                <Card className="p-10 text-center">
                    <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-secondary text-muted-foreground">
                        <Users className="h-6 w-6" />
                    </span>
                    <h3 className="mt-4 text-base font-semibold text-foreground">
                        {query ? 'No students match your search' : 'No students yet'}
                    </h3>
                    <p className="mt-1 text-sm text-muted-foreground">
                        {query
                            ? 'Try a different name, email, student ID or wallet address.'
                            : 'Add students one at a time, or import a whole cohort from CSV.'}
                    </p>
                </Card>
            ) : (
                <Card className="overflow-hidden">
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                            <thead className="border-b border-border bg-secondary/40">
                                <tr className="text-xs uppercase tracking-wide text-muted-foreground">
                                    <th className="px-5 py-3 font-semibold">Student</th>
                                    <th className="px-5 py-3 font-semibold">Student ID</th>
                                    <th className="px-5 py-3 font-semibold">Wallet</th>
                                    <th className="px-5 py-3 font-semibold">Status</th>
                                    <th className="px-5 py-3" />
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-border">
                                {students.map((student) => (
                                    <tr key={student.id} className="transition-colors hover:bg-secondary/40">
                                        <td className="px-5 py-4">
                                            <p className="font-semibold text-foreground">{student.name}</p>
                                            <p className="text-xs text-muted-foreground">{student.email}</p>
                                        </td>
                                        <td className="px-5 py-4 text-muted-foreground">
                                            {student.studentRef || '—'}
                                        </td>
                                        <td className="px-5 py-4 font-mono text-xs text-muted-foreground">
                                            {student.walletAddress
                                                ? `${student.walletAddress.slice(0, 6)}…${student.walletAddress.slice(-4)}`
                                                : '—'}
                                        </td>
                                        <td className="px-5 py-4">
                                            <StatusBadge student={student} />
                                        </td>
                                        <td className="px-5 py-4">
                                            <div className="flex justify-end gap-1.5">
                                                <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    onClick={() => {
                                                        setEditing(student);
                                                        setEditForm({
                                                            name: student.name,
                                                            studentRef: student.studentRef ?? '',
                                                            walletAddress: student.walletAddress ?? '',
                                                        });
                                                    }}
                                                    aria-label={`Edit ${student.name}`}
                                                    title="Edit"
                                                >
                                                    <Pencil className="h-3.5 w-3.5" />
                                                </Button>
                                                {(student.status === 'invited' || (student.status === 'active' && !student.hasAccount)) && (
                                                    <Button
                                                        variant="ghost"
                                                        size="sm"
                                                        onClick={() => handleInvite(student)}
                                                        disabled={invitingId !== null || bulkInvited !== null}
                                                        aria-label={`${student.invitedAt ? 'Invite again' : 'Invite'}: ${student.name}`}
                                                        title={student.invitedAt ? 'Email the invitation again' : 'Email an invitation'}
                                                    >
                                                        <Mail className="h-3.5 w-3.5" />
                                                    </Button>
                                                )}
                                                <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    onClick={() => handleToggleStatus(student)}
                                                    title={
                                                        student.status === 'deactivated'
                                                            ? 'Reactivate'
                                                            : 'Deactivate'
                                                    }
                                                    aria-label={
                                                        student.status === 'deactivated'
                                                            ? `Reactivate ${student.name}`
                                                            : `Deactivate ${student.name}`
                                                    }
                                                >
                                                    <UserMinus className="h-3.5 w-3.5" />
                                                </Button>
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </Card>
            )}

            {/* Add student */}
            <Dialog
                open={addOpen}
                onOpenChange={(open) => {
                    setAddOpen(open);
                    if (!open) {
                        setForm(EMPTY_FORM);
                        setFormError('');
                    }
                }}
            >
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>Add student</DialogTitle>
                        <DialogDescription>
                            We email them a private link to choose their own password. You can add their
                            wallet later, but you need it to issue them a credential.
                        </DialogDescription>
                    </DialogHeader>

                    <form onSubmit={handleAdd} className="space-y-4 py-2">
                        <div className="space-y-2">
                            <Label htmlFor="student-name">Full name</Label>
                            <Input
                                id="student-name"
                                value={form.name}
                                onChange={(event) => setForm({ ...form, name: event.target.value })}
                                required
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="student-email">Email</Label>
                            <Input
                                id="student-email"
                                type="email"
                                value={form.email}
                                onChange={(event) => setForm({ ...form, email: event.target.value })}
                                required
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="student-ref">Student ID (optional)</Label>
                            <Input
                                id="student-ref"
                                value={form.studentRef}
                                onChange={(event) =>
                                    setForm({ ...form, studentRef: event.target.value })
                                }
                                placeholder="ENR-2026-0142"
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="student-wallet">Wallet address (optional)</Label>
                            <Input
                                id="student-wallet"
                                value={form.walletAddress}
                                onChange={(event) =>
                                    setForm({ ...form, walletAddress: event.target.value })
                                }
                                placeholder="G…"
                                className="font-mono text-xs"
                            />
                        </div>

                        {formError && (
                            <div
                                className="rounded-lg border border-destructive/25 bg-destructive/8 px-4 py-3 text-sm text-destructive"
                                role="alert"
                            >
                                {formError}
                            </div>
                        )}

                        <DialogFooter>
                            <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                                Cancel
                            </Button>
                            <Button type="submit" disabled={submitting}>
                                {submitting ? 'Adding…' : 'Add and invite'}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>

            {/* CSV import */}
            <Dialog
                open={importOpen}
                onOpenChange={(open) => {
                    setImportOpen(open);
                    if (!open) {
                        setImportRows([]);
                        setImportErrors([]);
                        setRowErrors([]);
                        setImportReport(null);
                    }
                }}
            >
                <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
                    <DialogHeader>
                        <DialogTitle>Import students from CSV</DialogTitle>
                        <DialogDescription>
                            Every row is checked first. Rows with problems are listed and skipped, and the
                            rest are imported.
                        </DialogDescription>
                    </DialogHeader>

                    <div className="space-y-4 py-2">
                        <div className="flex flex-wrap items-center gap-2">
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => downloadStudentCsvTemplate()}
                            >
                                <Download className="h-4 w-4" />
                                Download template
                            </Button>
                            <Input
                                type="file"
                                accept=".csv,text/csv"
                                className="max-w-xs"
                                aria-label="Choose a CSV file"
                                onChange={(event) => {
                                    const file = event.target.files?.[0];
                                    if (file) handleFile(file);
                                }}
                            />
                        </div>

                        {importErrors.length > 0 && (
                            <div className="rounded-lg border border-destructive/25 bg-destructive/8 p-4">
                                <p className="text-sm font-semibold text-destructive">
                                    This file could not be read
                                </p>
                                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-destructive/90">
                                    {importErrors.map((message) => (
                                        <li key={message}>{message}</li>
                                    ))}
                                </ul>
                            </div>
                        )}

                        {importRows.length > 0 && (
                            <div className="rounded-lg border border-border p-4">
                                <p className="text-sm text-foreground">
                                    <span className="font-semibold">{validRowCount}</span> of{' '}
                                    <span className="font-semibold">{importRows.length}</span> rows
                                    are ready to import.
                                </p>

                                {rowErrors.some((entry) => entry.errors.length > 0) && (
                                    <div className="mt-3 max-h-56 overflow-y-auto rounded border border-destructive/20 bg-destructive/5 p-3">
                                        <ul className="space-y-2 text-xs text-destructive/90">
                                            {rowErrors
                                                .filter((entry) => entry.errors.length > 0)
                                                .map((entry) => (
                                                    <li key={entry.row.rowNumber}>
                                                        <span className="font-semibold">
                                                            Row {entry.row.rowNumber}
                                                            {entry.row.email ? ` (${entry.row.email})` : ''}:
                                                        </span>{' '}
                                                        {entry.errors.join(' ')}
                                                    </li>
                                                ))}
                                        </ul>
                                    </div>
                                )}
                            </div>
                        )}

                        {importReport && (
                            <div className="rounded-lg border border-success/25 bg-success/8 p-4 text-sm">
                                <p className="font-semibold text-success">
                                    Imported {importReport.created} {importReport.created === 1 ? 'student' : 'students'}.
                                </p>
                                {importReport.created > 0 && (
                                    <p className="mt-1 text-muted-foreground">
                                        They have not been invited yet. Close this window and choose
                                        “Email invitations” when you are ready.
                                    </p>
                                )}
                                {importReport.rejected.length > 0 && (
                                    <>
                                        <p className="mt-2 text-muted-foreground">
                                            {importReport.rejected.length} could not be imported:
                                        </p>
                                        <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                                            {importReport.rejected.map((entry) => (
                                                <li key={entry.email}>
                                                    {entry.email}: {entry.error}
                                                </li>
                                            ))}
                                        </ul>
                                    </>
                                )}
                            </div>
                        )}
                    </div>

                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={() => setImportOpen(false)}>
                            Close
                        </Button>
                        <Button
                            type="button"
                            onClick={handleImport}
                            disabled={importing || validRowCount === 0}
                        >
                            {importing ? 'Importing…' : `Import ${validRowCount} ${validRowCount === 1 ? 'student' : 'students'}`}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Edit student */}
            <Dialog open={Boolean(editing)} onOpenChange={(open) => !open && setEditing(null)}>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>Edit student</DialogTitle>
                        <DialogDescription>
                            {editing?.email} — the email address identifies this student&apos;s
                            account and cannot be changed here.
                        </DialogDescription>
                    </DialogHeader>

                    <form onSubmit={handleSaveEdit} className="space-y-4 py-2">
                        <div className="space-y-2">
                            <Label htmlFor="edit-name">Full name</Label>
                            <Input
                                id="edit-name"
                                value={editForm.name}
                                onChange={(event) =>
                                    setEditForm({ ...editForm, name: event.target.value })
                                }
                                required
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="edit-ref">Student ID</Label>
                            <Input
                                id="edit-ref"
                                value={editForm.studentRef}
                                onChange={(event) =>
                                    setEditForm({ ...editForm, studentRef: event.target.value })
                                }
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="edit-wallet">Wallet address</Label>
                            <Input
                                id="edit-wallet"
                                value={editForm.walletAddress}
                                onChange={(event) =>
                                    setEditForm({ ...editForm, walletAddress: event.target.value })
                                }
                                placeholder="G…"
                                className="font-mono text-xs"
                            />
                        </div>

                        <DialogFooter>
                            <Button type="button" variant="outline" onClick={() => setEditing(null)}>
                                Cancel
                            </Button>
                            <Button type="submit" disabled={submitting}>
                                {submitting ? 'Saving…' : 'Save changes'}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>

        </div>
    );
}
