import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { pageMetadata } from '@/lib/pageMetadata';

export const metadata: Metadata = {
    ...pageMetadata({
        title: 'Create a new password',
        description: 'Choose a new Acredia password.',
        path: '/auth/reset-password',
        card: 'site',
    }),
    robots: { index: false },
};

export default function Layout({ children }: { children: ReactNode }) {
    return children;
}
