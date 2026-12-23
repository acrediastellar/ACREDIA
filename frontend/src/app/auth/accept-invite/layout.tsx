import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { pageMetadata } from '@/lib/pageMetadata';

export const metadata: Metadata = {
    ...pageMetadata({
        title: 'Accept your invitation',
        description: 'Set up your Acredia account from an invitation.',
        path: '/auth/accept-invite',
        card: 'site',
    }),
    robots: { index: false },
};

export default function Layout({ children }: { children: ReactNode }) {
    return children;
}
