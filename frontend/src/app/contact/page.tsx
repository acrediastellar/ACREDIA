import type { Metadata } from 'next';
import { Building2, GraduationCap, Mail, ShieldCheck } from 'lucide-react';
import { PageHero } from '@/components/marketing/PageHero';
import { PageTransition } from '@/components/marketing/PageTransition';
import { SiteLink } from '@/components/marketing/SiteLink';
import { SiteNavbar } from '@/components/marketing/SiteNavbar';
import { SiteFooter } from '@/components/marketing/SiteFooter';
import { ContactForm } from '@/components/marketing/ContactForm';
import { CONTACT_EMAIL, CONTACT_MAILTO, TWITTER_HANDLE, TWITTER_URL, hasTwitter } from '@/lib/contact';
import { pageMetadata } from '@/lib/pageMetadata';

export const metadata: Metadata = pageMetadata({
    title: 'Contact',
    description:
        'Get in touch with the Acredia team about issuing credentials, verification, partnerships, or support.',
    path: '/contact',
    card: 'own',
});

function XMark({ className }: { className?: string }) {
    return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
            <path d="M18.9 2.2h3.4l-7.5 8.6 8.8 11.6h-6.9l-5.4-7-6.2 7H1.7l8-9.2L1.3 2.2h7.1l4.9 6.4 5.6-6.4Zm-1.2 18.2h1.9L6.4 4.1H4.4l13.3 16.3Z" />
        </svg>
    );
}

const reasons = [
    {
        icon: Building2,
        title: 'For institutions',
        description:
            'Tell us your institution’s name, country and what you award. We’ll walk you through getting set up.',
    },
    {
        icon: GraduationCap,
        title: 'For students',
        description:
            'Trouble accessing or sharing a credential? Include your token ID and we’ll look into it.',
    },
    {
        icon: ShieldCheck,
        title: 'Security reports',
        description:
            'Found a vulnerability? Email us directly instead of opening a public issue, and we’ll respond quickly.',
    },
];

export default function ContactPage() {
    return (
        <PageTransition>
        <div className="flex min-h-dvh flex-col">
            <SiteNavbar />

                <main id="main" className="flex-1">
                    <PageHero
                        title="Talk to us"
                        description="Ask about issuing, checking or connecting Acredia to your own systems. Write from any country, and we will reply by email."
                    />

                    <section className="section-pad">
                        <div className="container-shell grid items-start gap-14 lg:grid-cols-[1.15fr_1fr] lg:gap-20">
                            <div className="rounded-3xl border border-border bg-card p-6 shadow-md sm:p-9">
                                <h2 className="text-2xl font-semibold text-foreground">Send us a message</h2>
                                <p className="mt-1.5 text-muted-foreground">
                                    We typically reply within a couple of business days.
                                </p>
                                <div className="mt-7">
                                    <ContactForm />
                                </div>
                            </div>

                            <div>
                                <ul className="space-y-8">
                                    {reasons.map((reason) => (
                                        <li key={reason.title} className="flex gap-4">
                                            <reason.icon className="mt-0.5 h-6 w-6 shrink-0 text-gold" />
                                            <div>
                                                <h3 className="font-semibold text-foreground">{reason.title}</h3>
                                                <p className="mt-1 leading-7 text-muted-foreground">{reason.description}</p>
                                            </div>
                                        </li>
                                    ))}
                                </ul>

                                <div className="mt-10 space-y-4 border-t border-border pt-8">
                                    <a href={CONTACT_MAILTO} className="flex min-w-0 items-center gap-4 font-medium text-primary underline-offset-4 hover:underline">
                                        <Mail className="h-5 w-5 shrink-0 text-gold" />
                                        <span className="truncate">{CONTACT_EMAIL}</span>
                                    </a>

                                    {/* Rendered only when a real handle is configured —
                                        see hasTwitter in @/lib/contact. */}
                                    {hasTwitter && (
                                        <a
                                            href={TWITTER_URL as string}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="flex min-w-0 items-center gap-4 font-medium text-primary underline-offset-4 hover:underline"
                                        >
                                            <XMark className="h-4 w-5 shrink-0 text-gold" />
                                            <span className="truncate">{TWITTER_HANDLE} on X</span>
                                        </a>
                                    )}
                                </div>

                                <p className="mt-8 leading-7 text-muted-foreground">
                                    New to Acredia?{' '}
                                    <SiteLink href="/#how-it-works" className="font-medium text-primary underline underline-offset-4">
                                        See how it works
                                    </SiteLink>{' '}
                                    first.
                                </p>
                            </div>
                        </div>
                    </section>
                </main>

            <SiteFooter />
        </div>
        </PageTransition>
    );
}
