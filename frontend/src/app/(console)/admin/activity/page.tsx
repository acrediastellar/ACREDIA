'use client';

import { useCallback, useEffect, useState } from 'react';
import { ConsolePage } from '@/components/console/ConsoleShell';
import { AuditEntryList, type AuditListEntry } from '@/components/admin/AuditEntryList';
import { Pager } from '@/components/admin/Pager';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { ACTION_LABELS } from '@/lib/adminActivity';
import { adminFetch } from '@/lib/adminApi';
import { captureException } from '@/lib/debug';

interface ActivityResponse {
    entries: AuditListEntry[];
    total: number;
    page: number;
    pageSize: number;
}

export default function AdminActivityPage() {
    const [page, setPage] = useState(1);
    const [action, setAction] = useState('');
    const [data, setData] = useState<ActivityResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [attempt, setAttempt] = useState(0);

    const load = useCallback(
        async (isCurrent: () => boolean) => {
            setLoading(true);
            try {
                const query = new URLSearchParams({ page: String(page) });
                if (action) query.set('action', action);
                const result = await adminFetch<ActivityResponse>(`/api/admin/activity?${query}`);
                if (!isCurrent()) return;
                setData(result);
                setError('');
            } catch (err) {
                if (!isCurrent()) return;
                captureException(err, { context: 'adminActivity' });
                setError(err instanceof Error ? err.message : 'Failed to load activity');
            } finally {
                if (isCurrent()) setLoading(false);
            }
        },
        [page, action],
    );

    useEffect(() => {
        let current = true;
        load(() => current);
        return () => {
            current = false;
        };
    }, [load, attempt]);

    return (
        <ConsolePage
            title="Activity"
            subtitle="Who did what, across every institution"
        >
            <div className="mb-4 flex flex-col gap-1.5 sm:max-w-xs">
                <Label htmlFor="activity-action">Show</Label>
                <select
                    id="activity-action"
                    value={action}
                    onChange={(event) => {
                        setAction(event.target.value);
                        setPage(1);
                    }}
                    className="h-10 rounded-md border border-input bg-card px-3 text-sm text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none"
                >
                    <option value="">All activity</option>
                    {Object.entries(ACTION_LABELS).map(([value, label]) => (
                        <option key={value} value={value}>
                            {label}
                        </option>
                    ))}
                </select>
            </div>

            {error ? (
                <Card className="gap-0 border-destructive/25 bg-destructive/8 p-6">
                    <p className="text-sm font-semibold text-destructive" role="alert">
                        {error}
                    </p>
                    <div className="mt-4">
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setAttempt((value) => value + 1)}
                        >
                            Try again
                        </Button>
                    </div>
                </Card>
            ) : !data ? (
                <Card className="gap-0 p-6">
                    <Skeleton className="h-5 w-56" />
                    <Skeleton className="mt-4 h-4 w-full max-w-md" />
                </Card>
            ) : (
                <div className="space-y-4" aria-busy={loading}>
                    <Card className={`gap-0 overflow-hidden py-0 ${loading ? 'opacity-60' : ''}`}>
                        {data.entries.length === 0 ? (
                            <p className="p-8 text-center text-sm text-muted-foreground">
                                {action ? 'Nothing of this kind yet.' : 'Nothing has been recorded yet.'}
                            </p>
                        ) : (
                            <AuditEntryList entries={data.entries} />
                        )}
                    </Card>
                    <Pager
                        page={page}
                        pageSize={data.pageSize}
                        total={data.total}
                        disabled={loading}
                        onChange={setPage}
                    />
                </div>
            )}
        </ConsolePage>
    );
}
