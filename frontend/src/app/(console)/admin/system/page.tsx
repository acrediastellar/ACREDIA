'use client';

import { useCallback, useEffect, useState } from 'react';
import { ConsolePage } from '@/components/console/ConsoleShell';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { adminFetch, formatDateTime } from '@/lib/adminApi';
import { captureException } from '@/lib/debug';

interface SystemStatus {
    runs: { name: string; every: string; status: string | null; at: string | null }[];
    syncedLedger: number | null;
    email: {
        configured: boolean;
        waiting: number;
        sent: number;
        failed: number;
        failures: { id: string; to: string; subject: string; reason: string | null; at: string }[];
    };
    errors: {
        total: number;
        items: {
            id: string;
            message: string;
            where: string | null;
            occurrences: number;
            firstSeenAt: string;
            lastSeenAt: string;
        }[];
    };
}

const RUN_STATUS: Record<string, { label: string; className: string }> = {
    succeeded: { label: 'Worked', className: 'text-success' },
    partial: { label: 'Needs attention', className: 'text-warning' },
    failed: { label: 'Failed', className: 'text-destructive' },
    running: { label: 'Running', className: 'text-muted-foreground' },
};

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
    return (
        <section aria-label={title}>
            <h2 className="text-base font-semibold text-foreground">{title}</h2>
            {note && <p className="mt-1 text-sm text-muted-foreground">{note}</p>}
            <Card className="mt-3 gap-0 overflow-hidden py-0">{children}</Card>
        </section>
    );
}

export default function AdminSystemPage() {
    const [data, setData] = useState<SystemStatus | null>(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState<string | null>(null);

    const load = useCallback(async () => {
        try {
            setData(await adminFetch<SystemStatus>('/api/admin/system'));
            setError('');
        } catch (cause) {
            captureException(cause, { context: 'adminSystem' });
            setError(cause instanceof Error ? cause.message : 'Failed to load system status');
        }
    }, []);

    useEffect(() => {
        void load();
    }, [load]);

    const act = async (action: 'retry_email' | 'resolve_error', id: string) => {
        setBusy(id);
        try {
            await adminFetch('/api/admin/system', { method: 'POST', body: JSON.stringify({ action, id }) });
            await load();
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : 'The change could not be saved');
        } finally {
            setBusy(null);
        }
    };

    return (
        <ConsolePage title="System" subtitle="Scheduled jobs, emails and errors">
            {error && (
                <Card className="mb-6 gap-0 border-destructive/25 bg-destructive/8 p-5">
                    <p className="text-sm font-semibold text-destructive" role="alert">{error}</p>
                    <div className="mt-3">
                        <Button variant="outline" size="sm" onClick={() => void load()}>Reload</Button>
                    </div>
                </Card>
            )}
            {!data ? (
                !error && (
                    <Card className="gap-0 p-6">
                        <Skeleton className="h-5 w-56" />
                        <Skeleton className="mt-4 h-4 w-full max-w-md" />
                    </Card>
                )
            ) : (
                <div className="space-y-8">
                    <Section
                        title="Scheduled jobs"
                        note={data.syncedLedger ? `Blockchain changes are copied up to ledger ${data.syncedLedger.toLocaleString('en-US')}.` : undefined}
                    >
                        <ul className="divide-y divide-border">
                            {data.runs.map((run) => {
                                const status = run.status ? RUN_STATUS[run.status] : null;
                                return (
                                    <li key={run.name} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 p-4">
                                        <div>
                                            <p className="text-sm font-medium text-foreground">{run.name}</p>
                                            <p className="text-xs text-muted-foreground">{run.every}</p>
                                        </div>
                                        <p className="text-sm text-muted-foreground">
                                            <span className={`font-medium ${status?.className ?? ''}`}>{status?.label ?? 'Has not run yet'}</span>
                                            {run.at && ` · ${formatDateTime(run.at)}`}
                                        </p>
                                    </li>
                                );
                            })}
                        </ul>
                    </Section>

                    <Section
                        title="Emails"
                        note={`${data.email.waiting} waiting · ${data.email.sent} sent in the last 30 days · ${data.email.failed} failed`}
                    >
                        {!data.email.configured && (
                            <p className="border-b border-border bg-warning/8 p-4 text-sm text-foreground">
                                Email sending is not set up, so notices are waiting. They are dropped after 7 days.
                            </p>
                        )}
                        {data.email.failures.length === 0 ? (
                            <p className="p-6 text-center text-sm text-muted-foreground">No failed emails.</p>
                        ) : (
                            <ul className="divide-y divide-border">
                                {data.email.failures.map((email) => (
                                    <li key={email.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                                        <div className="min-w-0">
                                            <p className="text-sm font-medium break-words text-foreground">{email.subject}</p>
                                            <p className="text-xs break-all text-muted-foreground">{email.to} · {formatDateTime(email.at)}</p>
                                            {email.reason && <p className="mt-1 text-xs break-words text-destructive">{email.reason}</p>}
                                        </div>
                                        <Button
                                            variant="outline" size="sm" disabled={busy !== null}
                                            aria-label={`Send again to ${email.to}`}
                                            onClick={() => void act('retry_email', email.id)}
                                        >
                                            {busy === email.id ? 'Sending…' : 'Send again'}
                                        </Button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Section>

                    <Section
                        title="Errors"
                        note={data.errors.total > data.errors.items.length
                            ? `Showing the latest ${data.errors.items.length} of ${data.errors.total}.`
                            : 'Private details are removed before an error is saved.'}
                    >
                        {data.errors.items.length === 0 ? (
                            <p className="p-6 text-center text-sm text-muted-foreground">No open errors.</p>
                        ) : (
                            <ul className="divide-y divide-border">
                                {data.errors.items.map((item) => (
                                    <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                                        <div className="min-w-0 max-w-full">
                                            <p className="text-sm font-medium break-words text-foreground">{item.message}</p>
                                            <p className="text-xs break-words text-muted-foreground">
                                                {item.where && `${item.where} · `}
                                                {item.occurrences === 1 ? 'Once' : `${item.occurrences} times`} · last {formatDateTime(item.lastSeenAt)}
                                            </p>
                                        </div>
                                        <Button
                                            variant="outline" size="sm" disabled={busy !== null}
                                            aria-label={`Mark as resolved: ${item.message}`}
                                            onClick={() => void act('resolve_error', item.id)}
                                        >
                                            {busy === item.id ? 'Saving…' : 'Mark as resolved'}
                                        </Button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Section>
                </div>
            )}
        </ConsolePage>
    );
}
