'use client';

import { BarChart2, FileSpreadsheet, List, Upload } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { ConsoleSkeleton } from '@/components/console/ConsoleSkeleton';
import {
    InfoField,
    InstitutionUnavailableCard,
    VerificationRequiredCard,
    WalletPromptCard,
    WalletStatus,
} from '@/components/console/ConsoleCards';
import { WalletMismatchCard } from '@/components/console/WalletMismatchCard';
import { ConsoleQuickLink } from '@/components/console/overview/ConsoleQuickLink';
import { useInstitutionProfile } from '@/hooks/useInstitutionProfile';
import { useAuth } from '@/contexts/AuthContext';

function statusToneClass(status: string): string {
    if (status === 'verified') return 'text-success';
    if (status === 'pending') return 'text-warning';
    if (status === 'rejected' || status === 'suspended') return 'text-destructive';
    return 'text-muted-foreground';
}

/** Landing section of the institution console — account state and shortcuts. */
export function InstitutionOverview() {
    const { user } = useAuth();
    const profile = useInstitutionProfile();

    if (profile.loading) {
        return <ConsoleSkeleton hideHeading />;
    }

    if (!profile.institutionId) {
        return <InstitutionUnavailableCard unlinked={profile.unlinked} />;
    }

    return (
        <div className="space-y-6">
            <Card className="p-6">
                <h2 className="mb-5 text-base font-semibold text-foreground">
                    {profile.institutionName || 'Your institution'}
                </h2>
                <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
                    <InfoField label="Signed in as">{user?.email}</InfoField>
                    <InfoField label="Wallet">
                        <WalletStatus address={profile.address} linking={profile.linkingWallet} />
                    </InfoField>
                    <InfoField label="Status">
                        <span
                            className={`inline-flex items-center gap-1.5 font-semibold capitalize ${statusToneClass(profile.status)}`}
                        >
                            {profile.status}
                        </span>
                    </InfoField>
                </div>
            </Card>

            {profile.status !== 'verified' && (
                <VerificationRequiredCard status={profile.status} />
            )}

            <WalletMismatchCard profile={profile} />

            {!profile.address && (
                <WalletPromptCard message="Connect the Stellar wallet your institution issues with. You need it to issue and revoke credentials." />
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <ConsoleQuickLink
                    href="/dashboard/issue"
                    icon={Upload}
                    title="Issue credential"
                    description="Issue one credential with its document."
                    cta="Issue a credential"
                />
                <ConsoleQuickLink
                    href="/dashboard/batch-import"
                    icon={FileSpreadsheet}
                    iconClassName="bg-gold/12 text-gold"
                    title="Batch import"
                    description="Issue many credentials at once from a CSV file."
                    cta="Start a batch"
                />
                <ConsoleQuickLink
                    href="/dashboard/issued"
                    icon={List}
                    title="Issued credentials"
                    description="Search everything you have issued, and revoke when needed."
                    cta="View issued credentials"
                />
                <ConsoleQuickLink
                    href="/dashboard/analytics"
                    icon={BarChart2}
                    iconClassName="bg-gold/12 text-gold"
                    title="Analytics"
                    description="Credentials issued and checked over time."
                    cta="Open analytics"
                />
            </div>
        </div>
    );
}
