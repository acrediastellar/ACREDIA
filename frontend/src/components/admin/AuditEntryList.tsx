import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import { actionLabel, auditTransactionHash, describeAuditEntry } from '@/lib/adminActivity';
import { formatDateTime } from '@/lib/adminApi';
import { getExplorerTxUrl } from '@/lib/stellar';

export interface AuditListEntry {
    id: string;
    action: string;
    actorEmail: string | null;
    requesterEmail: string | null;
    previousPocEmail: string | null;
    newPocEmail: string | null;
    details: Record<string, unknown>;
    createdAt: string | null;
    institutionId?: string | null;
    institutionName?: string | null;
}

/** Audit entries as a list: readable on a phone, unlike a five-column table. */
export function AuditEntryList({ entries }: { entries: AuditListEntry[] }) {
    return (
        <ul className="divide-y divide-border">
            {entries.map((entry) => {
                const summary = describeAuditEntry(entry);
                const hash = auditTransactionHash(entry.details);
                return (
                    <li
                        key={entry.id}
                        className="flex flex-col gap-1 px-6 py-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6"
                    >
                        <div className="min-w-0">
                            <p className="text-sm font-semibold text-foreground">
                                {actionLabel(entry.action)}
                                {entry.institutionId && entry.institutionName && (
                                    <>
                                        {' · '}
                                        <Link
                                            href={`/admin/institutions/${entry.institutionId}`}
                                            className="font-medium text-primary hover:underline"
                                        >
                                            {entry.institutionName}
                                        </Link>
                                    </>
                                )}
                            </p>
                            {summary && (
                                <p className="mt-0.5 text-sm break-words text-muted-foreground">
                                    {summary}
                                </p>
                            )}
                            <p className="mt-1 text-xs break-words text-muted-foreground">
                                {entry.actorEmail
                                    ? `By ${entry.actorEmail}`
                                    : entry.action === 'accept_invite'
                                      ? 'By the invited person'
                                      : 'Account not recorded'}
                                {entry.requesterEmail && ` · requested by ${entry.requesterEmail}`}
                                {hash && (
                                    <>
                                        {' · '}
                                        <a
                                            href={getExplorerTxUrl(hash)}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="inline-flex items-center gap-1 text-primary hover:underline"
                                        >
                                            View transaction
                                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                        </a>
                                    </>
                                )}
                            </p>
                        </div>
                        <time
                            dateTime={entry.createdAt ?? undefined}
                            className="shrink-0 text-xs text-muted-foreground"
                        >
                            {formatDateTime(entry.createdAt)}
                        </time>
                    </li>
                );
            })}
        </ul>
    );
}
