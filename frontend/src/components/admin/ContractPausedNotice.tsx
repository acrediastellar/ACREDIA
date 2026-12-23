'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CirclePause } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { adminFetch } from '@/lib/adminApi';
import type { ContractControls } from '@/lib/contractReads';
import { captureException } from '@/lib/debug';

/** Tells every admin that issuing is stopped. Renders nothing while it is not. */
export function ContractPausedNotice({ refreshToken }: { refreshToken?: number }) {
    const [paused, setPaused] = useState(false);

    useEffect(() => {
        let cancelled = false;
        adminFetch<{ contract: ContractControls }>('/api/admin/contract-state')
            .then((data) => {
                if (!cancelled) setPaused(data.contract.paused);
            })
            // The Contract page reports an unreachable network; this is only an alert.
            .catch((error) => captureException(error, { context: 'contractPausedNotice' }));
        return () => {
            cancelled = true;
        };
    }, [refreshToken]);

    if (!paused) return null;

    return (
        <Card className="flex-row items-start gap-3 border-destructive/30 bg-destructive/8 p-5">
            <CirclePause className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
            <div>
                <h2 className="text-sm font-bold text-foreground">The contract is paused</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                    Institutions cannot issue or revoke credentials.{' '}
                    <Link href="/admin/contract" className="font-semibold text-primary hover:underline">
                        Open contract controls
                    </Link>
                </p>
            </div>
        </Card>
    );
}
