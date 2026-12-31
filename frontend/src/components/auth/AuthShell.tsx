'use client';

import type { ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { CertificateScene } from '@/components/marketing/CertificateScene';
import { NetworkBadge } from '@/components/marketing/NetworkBadge';

interface AuthShellProps {
    title: ReactNode;
    subtitle?: ReactNode;
    children: ReactNode;
    footer?: ReactNode;
    /** Optional accent for the brand panel (e.g. admin). */
    variant?: 'default' | 'admin';
}

export function AuthShell({ title, subtitle, children, footer, variant = 'default' }: AuthShellProps) {
    return (
        <div className="grid min-h-dvh lg:grid-cols-2">
            {/* Brand panel */}
            <div className="relative isolate hidden flex-col overflow-hidden bg-brand-mesh px-10 py-10 lg:flex xl:px-14">
                {/* Top: brand */}
                <div className="relative z-10">
                    <Link href="/" className="flex items-center gap-2.5">
                        <Image
                            src="/logo.svg"
                            alt=""
                            width={40}
                            height={40}
                            className="h-10 w-10 object-contain"
                        />
                        <span className="text-xl font-bold tracking-tight text-white">Acredia</span>
                    </Link>

                    <h2 className="mt-9 max-w-md text-3xl font-bold leading-tight tracking-tight text-white">
                        {variant === 'admin'
                            ? 'Administrator access.'
                            : 'Credentials the world can trust.'}
                    </h2>
                </div>

                <div aria-hidden="true" className="hero-rosette" />
                {variant === 'default' && (
                    <div className="relative my-10 flex flex-1 items-center">
                        <CertificateScene />
                    </div>
                )}

                {/* Bottom: network status */}
                <NetworkBadge className="relative z-10 mt-auto" tone="inverted" />
            </div>

            {/* Form panel */}
            <main id="main" className="flex min-h-dvh flex-col justify-center bg-background px-5 py-10 sm:px-6 lg:min-h-0 lg:px-12">
                <div className="mx-auto w-full max-w-md">
                    {/* Mobile brand (desktop shows it in the left panel) */}
                    <div className="mb-7 flex flex-col items-center lg:hidden">
                        <Link
                            href="/"
                            className="flex items-center gap-2.5"
                            aria-label="Acredia home"
                        >
                            <Image
                                src="/logo.svg"
                                alt=""
                                width={34}
                                height={34}
                                className="h-8 w-8 object-contain"
                            />
                            <span className="text-lg font-bold tracking-tight text-foreground">
                                Acredia
                            </span>
                        </Link>
                    </div>

                    <div className="mb-8 text-center lg:text-left">
                        <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
                            {title}
                        </h1>
                        {subtitle && (
                            <p className="mt-2 text-sm text-muted-foreground">{subtitle}</p>
                        )}
                    </div>

                    {children}

                    {footer && <div className="mt-8">{footer}</div>}

                    <div className="mt-8 flex justify-center border-t border-border pt-6 lg:justify-start">
                        <Link
                            href="/"
                            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
                        >
                            <ArrowLeft className="h-4 w-4" />
                            Back to home
                        </Link>
                    </div>
                </div>
            </main>
        </div>
    );
}
