'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';

/**
 * A thin gold line under the navbar while the next page loads, so a click on
 * a slow connection never looks ignored. CSS delays it slightly: a fast page
 * change shows nothing.
 */
export function RouteProgress() {
    const pathname = usePathname();
    const [target, setTarget] = useState<string | null>(null);

    useEffect(() => {
        const onClick = (event: MouseEvent) => {
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            const link = event.target instanceof Element ? event.target.closest('a') : null;
            if (!link || link.target === '_blank' || link.hasAttribute('download')) return;
            const url = new URL(link.href, window.location.href);
            if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
            setTarget(url.pathname);
        };
        document.addEventListener('click', onClick);
        return () => document.removeEventListener('click', onClick);
    }, []);

    // Cleared by arriving anywhere, including after a redirect.
    useEffect(() => setTarget(null), [pathname]);

    if (!target) return null;
    return <div className="route-progress" role="progressbar" aria-label="Loading page" />;
}
