'use client';

import { RouteStateScreen } from '@/components/route-state/RouteStateScreen';

export default function AdminMessagesError({
    error,
    reset,
}: {
    error: Error & { digest?: string };
    reset: () => void;
}) {
    return (
        <RouteStateScreen
            title="Messages unavailable"
            description="The messages could not be loaded. Please try again."
            actionLabel="Try again"
            secondaryActionLabel="Back to overview"
            secondaryActionHref="/admin"
            onAction={reset}
            error={error}
            variant="error"
        />
    );
}
