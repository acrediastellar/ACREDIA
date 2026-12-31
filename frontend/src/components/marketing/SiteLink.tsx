'use client';

import { useState, type ComponentProps } from 'react';
import Link from 'next/link';

/**
 * A link between public pages that loads the next page as soon as the
 * visitor points at it, focuses it or touches it, so the click feels instant.
 *
 * Every page is rendered per request (ADR 0007), and Next.js does not
 * prefetch such pages in full by default. Prefetching all visible links
 * would render many pages nobody opens; intent is a good predictor.
 */
export function SiteLink({ onMouseEnter, onFocus, onTouchStart, ...props }: ComponentProps<typeof Link>) {
    const [intent, setIntent] = useState(false);
    return (
        <Link
            {...props}
            prefetch={intent ? true : null}
            onMouseEnter={(event) => {
                setIntent(true);
                onMouseEnter?.(event);
            }}
            onFocus={(event) => {
                setIntent(true);
                onFocus?.(event);
            }}
            onTouchStart={(event) => {
                setIntent(true);
                onTouchStart?.(event);
            }}
        />
    );
}
