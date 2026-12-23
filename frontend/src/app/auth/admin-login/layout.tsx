import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { pageMetadata } from '@/lib/pageMetadata';

export const metadata: Metadata = {
    ...pageMetadata({
        title: 'Administrator sign-in',
        description: 'Sign in to the Acredia administrator console.',
        path: '/auth/admin-login',
        card: 'site',
    }),
    robots: { index: false },
};

export default function Layout({ children }: { children: ReactNode }) {
    return children;
}
