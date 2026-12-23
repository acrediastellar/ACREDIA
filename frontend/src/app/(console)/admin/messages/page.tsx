'use client';

import { useCallback, useEffect, useState } from 'react';
import { Mail } from 'lucide-react';
import { toast } from 'sonner';
import { ConsolePage } from '@/components/console/ConsoleShell';
import { Pager } from '@/components/admin/Pager';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { adminFetch, formatDateTime } from '@/lib/adminApi';
import { captureException } from '@/lib/debug';

type Status = 'new' | 'read' | 'replied' | 'spam';

interface ContactMessage {
    id: string;
    name: string;
    email: string;
    message: string;
    status: Status;
    createdAt: string;
    handledAt: string | null;
}

interface MessagesResponse {
    messages: ContactMessage[];
    total: number;
    unread: number;
    pageSize: number;
}

const FILTERS: { value: Status | ''; label: string }[] = [
    { value: '', label: 'All' },
    { value: 'new', label: 'New' },
    { value: 'read', label: 'Read' },
    { value: 'replied', label: 'Replied' },
    { value: 'spam', label: 'Spam' },
];

const NEXT_ACTIONS: Record<Status, { status: Status; label: string }[]> = {
    new: [
        { status: 'read', label: 'Mark as read' },
        { status: 'replied', label: 'Mark as replied' },
        { status: 'spam', label: 'Spam' },
    ],
    read: [
        { status: 'replied', label: 'Mark as replied' },
        { status: 'new', label: 'Mark as new' },
        { status: 'spam', label: 'Spam' },
    ],
    replied: [{ status: 'read', label: 'Reopen' }],
    spam: [{ status: 'read', label: 'Not spam' }],
};

export default function AdminMessagesPage() {
    const [filter, setFilter] = useState<Status | ''>('');
    const [page, setPage] = useState(1);
    const [data, setData] = useState<MessagesResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [savingId, setSavingId] = useState<string | null>(null);
    const [attempt, setAttempt] = useState(0);

    const load = useCallback(
        async (isCurrent: () => boolean) => {
            setLoading(true);
            try {
                const query = new URLSearchParams({ page: String(page) });
                if (filter) query.set('status', filter);
                const result = await adminFetch<MessagesResponse>(`/api/admin/messages?${query}`);
                if (!isCurrent()) return;
                setData(result);
                setError('');
            } catch (err) {
                if (!isCurrent()) return;
                captureException(err, { context: 'adminMessages' });
                setError(err instanceof Error ? err.message : 'Failed to load messages');
            } finally {
                if (isCurrent()) setLoading(false);
            }
        },
        [page, filter],
    );

    useEffect(() => {
        let current = true;
        load(() => current);
        return () => {
            current = false;
        };
    }, [load, attempt]);

    const update = async (id: string, status: Status) => {
        setSavingId(id);
        try {
            await adminFetch('/api/admin/messages', {
                method: 'PATCH',
                body: JSON.stringify({ id, status }),
            });
            setAttempt((value) => value + 1);
        } catch (err) {
            captureException(err, { context: 'adminMessageUpdate' });
            toast.error(err instanceof Error ? err.message : 'Failed to update the message');
        } finally {
            setSavingId(null);
        }
    };

    return (
        <ConsolePage
            title="Messages"
            subtitle={
                data
                    ? data.unread === 0
                        ? 'From the contact form. Nothing new.'
                        : `From the contact form. ${data.unread} new.`
                    : 'From the contact form'
            }
        >
            <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Filter messages">
                {FILTERS.map((item) => (
                    <Button
                        key={item.label}
                        size="sm"
                        variant={filter === item.value ? 'default' : 'outline'}
                        aria-pressed={filter === item.value}
                        onClick={() => {
                            setFilter(item.value);
                            setPage(1);
                        }}
                    >
                        {item.label}
                    </Button>
                ))}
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
            ) : data.messages.length === 0 ? (
                <Card className="gap-0 p-8 text-center">
                    <p className="text-sm text-muted-foreground">
                        {filter ? 'No messages here.' : 'Nobody has written yet.'}
                    </p>
                </Card>
            ) : (
                <div className="space-y-4" aria-busy={loading}>
                    <ul className={`space-y-3 ${loading ? 'opacity-60' : ''}`}>
                        {data.messages.map((message) => (
                            <li key={message.id}>
                                <Card className="gap-0 p-5">
                                    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                                        <div className="min-w-0">
                                            <h2 className="text-sm font-semibold break-words text-foreground">
                                                {message.name}
                                                {message.status === 'new' && (
                                                    <span className="ml-2 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                                                        New
                                                    </span>
                                                )}
                                                {message.status === 'replied' && (
                                                    <span className="ml-2 rounded-full bg-success/12 px-2 py-0.5 text-xs font-semibold text-success">
                                                        Replied
                                                    </span>
                                                )}
                                                {message.status === 'spam' && (
                                                    <span className="ml-2 rounded-full bg-secondary px-2 py-0.5 text-xs font-semibold text-muted-foreground">
                                                        Spam
                                                    </span>
                                                )}
                                            </h2>
                                            <p className="text-sm break-all text-muted-foreground">
                                                {message.email}
                                            </p>
                                        </div>
                                        <time
                                            dateTime={message.createdAt}
                                            className="text-xs text-muted-foreground"
                                        >
                                            {formatDateTime(message.createdAt)}
                                        </time>
                                    </div>
                                    <p className="mt-3 max-w-prose text-sm leading-6 break-words whitespace-pre-wrap text-foreground">
                                        {message.message}
                                    </p>
                                    <div className="mt-4 flex flex-wrap gap-2">
                                        <Button asChild size="sm">
                                            <a
                                                href={`mailto:${encodeURIComponent(message.email)}?subject=${encodeURIComponent('Your message to Acredia')}`}
                                            >
                                                <Mail className="h-4 w-4" />
                                                Reply by email
                                            </a>
                                        </Button>
                                        {NEXT_ACTIONS[message.status].map((next) => (
                                            <Button
                                                key={next.status}
                                                size="sm"
                                                variant="outline"
                                                disabled={savingId !== null}
                                                onClick={() => update(message.id, next.status)}
                                            >
                                                {next.label}
                                            </Button>
                                        ))}
                                    </div>
                                </Card>
                            </li>
                        ))}
                    </ul>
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
