import { ViewTransition, type ReactNode } from 'react';

/**
 * Cross-fades public pages when the visitor moves between them, while the
 * navbar stays still (see "Page transitions" in globals.css).
 *
 * It must be the outermost element of the page, or of the layout that brings
 * its own navbar: React only animates a <ViewTransition> that enters or
 * leaves with nothing in the DOM above it. Inside the page's <div> it does
 * nothing, silently (tests/playwright/publicSite.spec.ts).
 *
 * Browsers without view transitions, and visitors who ask for reduced
 * motion, get the new page at once.
 */
export function PageTransition({ children }: { children: ReactNode }) {
    return (
        <ViewTransition enter="page-enter" exit="page-exit" default="none">
            {children}
        </ViewTransition>
    );
}
