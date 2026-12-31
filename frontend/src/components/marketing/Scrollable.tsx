import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface ScrollableProps {
    /** What is inside, for screen readers, e.g. "Data retention table". */
    label: string;
    as?: 'div' | 'pre';
    className?: string;
    children: ReactNode;
}

/** A wide table or code sample that scrolls sideways, also with the keyboard. */
export function Scrollable({ label, as: Element = 'div', className, children }: ScrollableProps) {
    return (
        // Focusable on purpose: without it, arrow keys cannot scroll the content (WCAG 2.1.1).
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        <Element tabIndex={0} role="region" aria-label={label} className={cn('overflow-x-auto', className)}>
            {children}
        </Element>
    );
}
