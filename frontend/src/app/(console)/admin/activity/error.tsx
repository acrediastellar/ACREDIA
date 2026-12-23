'use client';

import { RouteStateScreen } from '@/components/route-state/RouteStateScreen';

export default function AdminActivityError({
    error,
    reset,
}: {
    error: Error & { digest?: string };
    reset: () => void;
}) {
    return (
        <RouteStateScreen
            title="Activity unavailable"
            description="The activity log could not be loaded. Please try again."
            actionLabel="Try again"
            secondaryActionLabel="Back to overview"
            secondaryActionHref="/admin"
            onAction={reset}
            error={error}
            variant="error"
        />
    );
}
