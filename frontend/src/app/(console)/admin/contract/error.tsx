'use client';

import { RouteStateScreen } from '@/components/route-state/RouteStateScreen';

export default function AdminContractError({
    error,
    reset,
}: {
    error: Error & { digest?: string };
    reset: () => void;
}) {
    return (
        <RouteStateScreen
            title="Contract controls unavailable"
            description="This page could not be loaded. Nothing on the contract was changed."
            actionLabel="Try again"
            secondaryActionLabel="Back to overview"
            secondaryActionHref="/admin"
            onAction={reset}
            error={error}
            variant="error"
        />
    );
}
