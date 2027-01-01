import Image from 'next/image';
import { SiteLink } from '@/components/marketing/SiteLink';
import { NetworkBadge } from '@/components/marketing/NetworkBadge';
import { XMark } from '@/components/marketing/XMark';
import { X_HANDLE, X_URL } from '@/lib/contact';

const footerNav: { heading: string; links: { label: string; href: string; external?: boolean }[] }[] = [
    {
        heading: 'Product',
        links: [
            { label: 'Verify a credential', href: '/verify' },
            { label: 'Verified issuers', href: '/issuers' },
            { label: 'For institutions', href: '/solutions/institutions' },
            { label: 'For students', href: '/solutions/students' },
            { label: 'About', href: '/about' },
        ],
    },
    {
        heading: 'Account',
        links: [
            { label: 'Sign in', href: '/auth/login' },
            { label: 'Administrator sign-in', href: '/auth/admin-login' },
        ],
    },
    {
        heading: 'Resources',
        links: [
            { label: 'Stellar network', href: 'https://stellar.org', external: true },
            { label: 'Stellar explorer', href: 'https://stellar.expert', external: true },
            { label: 'API documentation', href: '/docs/api' },
            { label: 'System status', href: '/status' },
            { label: 'Contact us', href: '/contact' },
        ],
    },
    {
        heading: 'Legal',
        links: [
            { label: 'Privacy Policy', href: '/legal/privacy' },
            { label: 'Terms of Service', href: '/legal/terms' },
            { label: 'Data Processing Agreement', href: '/legal/dpa' },
        ],
    },
];

export function SiteFooter() {
    return (
        <footer className="border-t border-border bg-secondary/40">
            <div className="container-shell py-14">
                <div className="grid grid-cols-2 gap-10 lg:grid-cols-[1.4fr_1fr_1fr_1fr_1fr]">
                    <div className="col-span-2 max-w-xs lg:col-span-1">
                        <SiteLink href="/" className="flex items-center gap-2.5" aria-label="Acredia home">
                            <Image
                                src="/logo.svg"
                                alt=""
                                width={44}
                                height={44}
                                className="h-11 w-11 object-contain"
                            />
                            <span className="text-lg font-bold tracking-tight text-foreground">
                                Acredia
                            </span>
                        </SiteLink>
                        <p className="mt-4 text-sm leading-6 text-muted-foreground">
                            Academic credentials that institutions issue, graduates share, and
                            anyone can check, from any country.
                        </p>
                        <NetworkBadge className="mt-5" />
                        <a
                            href={X_URL}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mt-5 flex w-fit items-center gap-2.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
                        >
                            <XMark className="h-4 w-4 shrink-0" />
                            {X_HANDLE} on X
                        </a>
                    </div>

                    {footerNav.map((column) => (
                        <div key={column.heading}>
                            <h3 className="text-sm font-semibold text-foreground">
                                {column.heading}
                            </h3>
                            <ul className="mt-4 space-y-3">
                                {column.links.map((link) => (
                                    <li key={link.label}>
                                        {link.external ? (
                                            <a
                                                href={link.href}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="text-sm text-muted-foreground transition-colors hover:text-foreground"
                                            >
                                                {link.label}
                                            </a>
                                        ) : (
                                            <SiteLink
                                                href={link.href}
                                                className="text-sm text-muted-foreground transition-colors hover:text-foreground"
                                            >
                                                {link.label}
                                            </SiteLink>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    ))}
                </div>

                <div className="mt-12 border-t border-border pt-6">
                    <p className="text-sm text-muted-foreground">
                        © {new Date().getFullYear()} Acredia. All rights reserved.
                    </p>
                </div>
            </div>
        </footer>
    );
}
