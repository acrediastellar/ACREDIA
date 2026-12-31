import { Metadata } from 'next';
import React from 'react';
import { PageTransition } from '@/components/marketing/PageTransition';
import { SiteFooter } from '@/components/marketing/SiteFooter';
import { SiteNavbar } from '@/components/marketing/SiteNavbar';
import { pageMetadata } from '@/lib/pageMetadata';

export const metadata: Metadata = pageMetadata({
    title: 'Verify a credential',
    description:
        'Instantly verify the cryptographic authenticity and on-chain status of academic credentials issued on the Stellar blockchain.',
    path: '/verify',
    card: 'own',
});

export default function VerifyLayout({ children }: { children: React.ReactNode }) {
    // Here, and not in the page, so they load once and stay put while a check
    // runs and its result replaces the form.
    return (
        <PageTransition>
        <div className="flex min-h-dvh flex-col bg-muted print:bg-white">
            <div className="contents print:hidden">
                <SiteNavbar />
            </div>
            {children}
            <div className="print:hidden">
                <SiteFooter />
            </div>
        </div>
        </PageTransition>
    );
}
