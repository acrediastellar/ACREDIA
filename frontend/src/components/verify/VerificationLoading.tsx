import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { VerificationPageShell } from '@/components/verify/VerificationPageShell';

/**
 * Shown while /verify loads. It uses the page's own frame, so the navbar and
 * heading stay in place and only the card below them changes.
 */
export function VerificationLoading() {
    return (
        <VerificationPageShell lede="Confirm that an academic credential is authentic and still valid.">
            <div role="status" aria-label="Loading verification">
                <Card className="p-5 sm:p-6">
                    <Skeleton className="h-5 w-40" />
                    <Skeleton className="h-10 w-full" />
                </Card>
            </div>
        </VerificationPageShell>
    );
}
