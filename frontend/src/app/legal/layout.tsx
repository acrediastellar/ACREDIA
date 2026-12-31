import type { ReactNode } from 'react';
import { PageTransition } from '@/components/marketing/PageTransition';
import { SiteNavbar } from '@/components/marketing/SiteNavbar';
import { SiteFooter } from '@/components/marketing/SiteFooter';

export default function LegalLayout({ children }: { children: ReactNode }) {
    return (
        <PageTransition>
        <div className="flex min-h-dvh flex-col">
            <SiteNavbar />
            <main id="main" className="flex-1">{children}</main>
            <SiteFooter />
        </div>
        </PageTransition>
    );
}
