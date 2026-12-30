import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
    title: 'Two-step login',
    robots: { index: false, follow: false },
};

export default function TwoStepLayout({ children }: { children: ReactNode }) {
    return children;
}
