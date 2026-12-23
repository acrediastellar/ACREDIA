import type { Metadata } from 'next';
import type { ReactNode } from 'react';

// Not for search engines, so no canonical URL or social card of its own.
export const metadata: Metadata = {
    title: 'Administrator sign-in',
    description: 'Sign in to the Acredia administrator console.',
    robots: { index: false },
};

export default function Layout({ children }: { children: ReactNode }) {
    return children;
}
