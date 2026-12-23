import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { pageMetadata } from '@/lib/pageMetadata';

export const metadata: Metadata = {
    ...pageMetadata({
        title: 'Administrator accounts',
        description: 'How Acredia administrator accounts are created.',
        path: '/auth/admin-setup',
        card: 'site',
    }),
    robots: { index: false },
};

export default function Layout({ children }: { children: ReactNode }) {
    return children;
}
