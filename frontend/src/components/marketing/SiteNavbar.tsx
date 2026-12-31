'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { Building2, ChevronDown, GraduationCap, Menu, ShieldCheck, X } from 'lucide-react';
import { RouteProgress } from '@/components/marketing/RouteProgress';
import { SiteLink } from '@/components/marketing/SiteLink';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { activeNetwork } from '@/lib/stellar';

const solutions = [
    {
        href: '/solutions/institutions',
        title: 'For institutions',
        description: 'Issue credentials and manage them',
        icon: Building2,
    },
    {
        href: '/solutions/students',
        title: 'For students',
        description: 'Keep and share what you have earned',
        icon: GraduationCap,
    },
];

const navLinks = [
    { href: '/verify', label: 'Verify' },
    { href: '/issuers', label: 'Issuers' },
    { href: '/about', label: 'About' },
    { href: '/contact', label: 'Contact' },
];

export function SiteNavbar() {
    const pathname = usePathname();
    const [mobileOpen, setMobileOpen] = useState(false);
    const [mobileSolutionsOpen, setMobileSolutionsOpen] = useState(false);
    const [solutionsOpen, setSolutionsOpen] = useState(false);
    const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    // Close menus on route change
    useEffect(() => {
        setMobileOpen(false);
        setMobileSolutionsOpen(false);
        setSolutionsOpen(false);
    }, [pathname]);

    // Escape closes whichever menu is open
    useEffect(() => {
        if (!mobileOpen && !solutionsOpen) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            setMobileOpen(false);
            setSolutionsOpen(false);
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [mobileOpen, solutionsOpen]);

    // Lock body scroll while the mobile sheet is open
    useEffect(() => {
        document.body.style.overflow = mobileOpen ? 'hidden' : '';
        return () => {
            document.body.style.overflow = '';
        };
    }, [mobileOpen]);

    const openSolutions = () => {
        if (closeTimer.current) clearTimeout(closeTimer.current);
        setSolutionsOpen(true);
    };
    const scheduleCloseSolutions = () => {
        if (closeTimer.current) clearTimeout(closeTimer.current);
        closeTimer.current = setTimeout(() => setSolutionsOpen(false), 160);
    };

    const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

    return (
        <header className="site-header sticky top-0 z-50 border-b border-border/70 bg-background/90 backdrop-blur-xl">
            <nav className="container-shell flex h-16 items-center justify-between gap-4" aria-label="Primary">
                {/* Brand */}
                <SiteLink href="/" className="flex items-center gap-2.5" aria-label="Acredia home">
                    <Image
                        src="/logo.png"
                        alt=""
                        width={44}
                        height={44}
                        className="h-11 w-11 object-contain"
                        priority
                    />
                    <div className="flex flex-col">
                        <span className="text-lg font-bold leading-none tracking-tight text-foreground">
                            Acredia
                        </span>
                        {activeNetwork.kind === 'testnet' && (
                            <span className="mt-1 w-fit rounded-sm bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-widest text-amber-800">
                                Testnet
                            </span>
                        )}
                    </div>
                </SiteLink>

                {/* Desktop nav */}
                <div className="hidden items-center gap-1 md:flex">
                    <div
                        className="relative"
                        onMouseEnter={openSolutions}
                        onMouseLeave={scheduleCloseSolutions}
                    >
                        <button
                            type="button"
                            className={cn(
                                'inline-flex items-center gap-1 rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground',
                                solutionsOpen && 'bg-secondary text-foreground',
                            )}
                            aria-expanded={solutionsOpen}
                            aria-haspopup="true"
                            onClick={() => setSolutionsOpen((v) => !v)}
                        >
                            Solutions
                            <ChevronDown
                                className={cn(
                                    'h-4 w-4 transition-transform',
                                    solutionsOpen && 'rotate-180',
                                )}
                            />
                        </button>

                        {solutionsOpen && (
                            <div
                                className="absolute left-0 top-full w-[360px] pt-2"
                                onMouseEnter={openSolutions}
                                onMouseLeave={scheduleCloseSolutions}
                            >
                                <div className="animate-in fade-in-0 slide-in-from-top-1 overflow-hidden rounded-2xl border border-border bg-popover p-2 shadow-lg duration-150">
                                    {solutions.map((item) => (
                                        <SiteLink
                                            key={item.href}
                                            href={item.href}
                                            className="flex items-start gap-3 rounded-xl p-3 transition-colors hover:bg-secondary"
                                        >
                                            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                                                <item.icon className="h-5 w-5" />
                                            </span>
                                            <span>
                                                <span className="block text-sm font-semibold text-foreground">
                                                    {item.title}
                                                </span>
                                                <span className="block text-xs text-muted-foreground">
                                                    {item.description}
                                                </span>
                                            </span>
                                        </SiteLink>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>

                    {navLinks.map((link) => (
                        <SiteLink
                            key={link.href}
                            href={link.href}
                            className={cn(
                                'relative rounded-lg px-3 py-2 text-sm font-medium transition-colors hover:bg-secondary hover:text-foreground',
                                isActive(link.href)
                                    ? 'text-foreground after:absolute after:inset-x-3 after:bottom-0.5 after:h-0.5 after:rounded-full after:bg-[var(--gold-500)]'
                                    : 'text-muted-foreground',
                            )}
                            aria-current={isActive(link.href) ? 'page' : undefined}
                        >
                            {link.label}
                        </SiteLink>
                    ))}
                </div>

                {/* Desktop actions */}
                <div className="hidden items-center gap-2 md:flex">
                    <Button asChild variant="ghost" size="sm">
                        <SiteLink href="/auth/login">Sign in</SiteLink>
                    </Button>
                    <Button asChild size="sm">
                        <SiteLink href="/contact">Request access</SiteLink>
                    </Button>
                </div>

                {/* Mobile trigger */}
                <button
                    type="button"
                    className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-foreground transition-colors hover:bg-secondary md:hidden"
                    aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
                    aria-expanded={mobileOpen}
                    onClick={() => setMobileOpen((v) => !v)}
                >
                    {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
                </button>
            </nav>
            <RouteProgress />

            {/* Mobile sheet */}
            {mobileOpen && (
                <div className="animate-in fade-in-0 slide-in-from-top-2 max-h-[calc(100dvh-4rem)] overflow-y-auto border-t border-border bg-background duration-200 md:hidden">
                    <div className="container-shell space-y-1 py-4">
                        <button
                            type="button"
                            className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium text-foreground hover:bg-secondary"
                            onClick={() => setMobileSolutionsOpen((v) => !v)}
                            aria-expanded={mobileSolutionsOpen}
                        >
                            Solutions
                            <ChevronDown
                                className={cn(
                                    'h-4 w-4 transition-transform',
                                    mobileSolutionsOpen && 'rotate-180',
                                )}
                            />
                        </button>
                        {mobileSolutionsOpen && (
                            <div className="space-y-1 pl-2">
                                {solutions.map((item) => (
                                    <SiteLink
                                        key={item.href}
                                        href={item.href}
                                        className="flex items-center gap-3 rounded-lg px-3 py-2.5 hover:bg-secondary"
                                    >
                                        <item.icon className="h-4 w-4 text-primary" />
                                        <span className="text-sm text-foreground">{item.title}</span>
                                    </SiteLink>
                                ))}
                            </div>
                        )}

                        {navLinks.map((link) => (
                            <SiteLink
                                key={link.href}
                                href={link.href}
                                className="flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-medium text-foreground hover:bg-secondary"
                            >
                                {link.href === '/verify' && <ShieldCheck className="h-4 w-4 text-primary" />}
                                {link.label}
                            </SiteLink>
                        ))}

                        <div className="grid grid-cols-2 gap-2 pt-3">
                            <Button asChild variant="outline">
                                <SiteLink href="/auth/login">Sign in</SiteLink>
                            </Button>
                            <Button asChild>
                                <SiteLink href="/contact">Request access</SiteLink>
                            </Button>
                        </div>
                    </div>
                </div>
            )}
        </header>
    );
}
