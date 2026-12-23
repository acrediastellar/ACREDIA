import type { Metadata } from 'next';
import type { ReactNode } from 'react';

// Not for search engines, so no canonical URL or social card of its own.
export const metadata: Metadata = {
    title: 'Administrator accounts',
    description: 'How Acredia administrator accounts are created.',
    robots: { index: false },
};

export default function Layout({ children }: { children: ReactNode }) {
    return children;
}
