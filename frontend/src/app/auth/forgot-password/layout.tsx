import type { Metadata } from 'next';
import type { ReactNode } from 'react';

// Not for search engines, so no canonical URL or social card of its own.
export const metadata: Metadata = {
    title: 'Reset your password',
    description: 'Get a link to choose a new Acredia password.',
    robots: { index: false },
};

export default function Layout({ children }: { children: ReactNode }) {
    return children;
}
