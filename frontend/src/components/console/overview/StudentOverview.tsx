'use client';

import { ShieldCheck, Wallet } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { InfoField } from '@/components/console/ConsoleCards';
import { ConsoleQuickLink } from '@/components/console/overview/ConsoleQuickLink';
import { useStudentWallet } from '@/hooks/useStudentWallet';
import { useAuth } from '@/contexts/AuthContext';

/** Landing section of the student console — account state and shortcuts. */
export function StudentOverview() {
    const { user } = useAuth();
    const { wallet } = useStudentWallet();
    const linked = wallet.status === 'ready' ? wallet.address : null;

    return (
        <div className="space-y-6">
            <Card className="p-6">
                <h2 className="mb-5 text-base font-semibold text-foreground">
                    Account information
                </h2>
                <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
                    <InfoField label="Email">{user?.email}</InfoField>
                    <InfoField label="Name">{user?.user_metadata?.name || 'Not set'}</InfoField>
                    <InfoField label="Wallet (optional)">
                        {linked ? `${linked.slice(0, 6)}…${linked.slice(-4)}` : wallet.status === 'ready' ? 'None linked' : '…'}
                    </InfoField>
                </div>
            </Card>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <ConsoleQuickLink
                    href="/dashboard/credentials"
                    icon={ShieldCheck}
                    title="My credentials"
                    description="Every credential issued to you, with sharing and verification links."
                    cta="View my credentials"
                />
                <ConsoleQuickLink
                    href="/dashboard/wallet"
                    icon={Wallet}
                    iconClassName="bg-gold/12 text-gold"
                    title="Wallet"
                    description="Optional. Link your own Stellar wallet, and new credentials will name it as the holder."
                    cta="Manage wallet"
                />
            </div>
        </div>
    );
}
