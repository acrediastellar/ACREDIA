import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { pageMetadata } from '@/lib/pageMetadata';

export const metadata: Metadata = {
    ...pageMetadata({
        title: 'Reset your password',
        description: 'Get a link to choose a new Acredia password.',
        path: '/auth/forgot-password',
        card: 'site',
    }),
    robots: { index: false },
};

export default function Layout({ children }: { children: ReactNode }) {
    return children;
}
