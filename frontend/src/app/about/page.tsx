import { Boxes, Check, Database, KeyRound, Layers, X } from 'lucide-react';
import { ClosingCta } from '@/components/marketing/ClosingCta';
import { Globe } from '@/components/marketing/Globe';
import { PageHero } from '@/components/marketing/PageHero';
import { PageTransition } from '@/components/marketing/PageTransition';
import { SiteFooter } from '@/components/marketing/SiteFooter';
import { SiteNavbar } from '@/components/marketing/SiteNavbar';
import { revealDelay } from '@/components/marketing/reveal';

const comparison = [
    {
        topic: 'Faking one',
        before: 'Paper and PDF credentials are easy to forge or alter',
        after: 'A changed credential no longer matches its public fingerprint',
    },
    {
        topic: 'Checking one',
        before: 'Confirming a degree can take days of letters and calls',
        after: 'Anyone can check in seconds from a link or QR code',
    },
    {
        topic: 'Sharing one',
        before: 'Graduates ask their institution each time someone needs proof',
        after: 'Graduates share it themselves, and need no wallet or app',
    },
    {
        topic: 'Years later',
        before: 'Records are lost when a school closes or a portal shuts down',
        after: 'The public record remains, even if an institution or Acredia closes',
    },
];

const architecture = [
    {
        icon: Layers,
        title: 'The Stellar network',
        description:
            'A public blockchain, running since 2014, that confirms transactions in about five seconds without mining.',
    },
    {
        icon: Boxes,
        title: 'One smart contract',
        description:
            'It decides who may issue, records each credential, and marks the ones that are revoked.',
    },
    {
        icon: Database,
        title: 'Private document storage',
        description:
            'Documents are kept in private storage. Their fingerprint is part of the public record, so anyone with a share link can confirm a document is the one that was issued.',
    },
    {
        icon: KeyRound,
        title: 'Checked institutions',
        description:
            'Acredia checks each institution before its wallet can issue. Every change to issuing rights is public on the blockchain.',
    },
];

export default function AboutPage() {
    return (
        <PageTransition>
        <div className="min-h-dvh bg-background text-foreground">
            <SiteNavbar />

                <main id="main">
                    <PageHero
                        title="A qualification should be easy to prove, wherever you go"
                        description="Acredia lets institutions record academic credentials on the Stellar blockchain, so a graduate can prove a qualification and an employer can check it without calling the institution."
                    />

                    {/* Before and after */}
                    <section className="section-pad">
                        <div className="container-shell">
                            <h2 className="reveal section-heading max-w-2xl">What we set out to fix</h2>
                            <div className="mt-12 divide-y divide-border border-y border-border">
                                {comparison.map((row) => (
                                    <div key={row.topic} className="reveal grid gap-x-10 gap-y-4 py-7 md:grid-cols-[11rem_1fr_1fr]">
                                        <h3 className="text-lg font-semibold text-foreground">{row.topic}</h3>
                                        <p className="flex gap-3 leading-7 text-muted-foreground">
                                            <X className="mt-1 h-5 w-5 shrink-0 text-destructive" aria-hidden="true" />
                                            <span>
                                                <span className="sr-only">Before: </span>
                                                {row.before}
                                            </span>
                                        </p>
                                        <p className="flex gap-3 leading-7 text-foreground">
                                            <Check className="mt-1 h-5 w-5 shrink-0 text-success" aria-hidden="true" />
                                            <span>
                                                <span className="sr-only">With Acredia: </span>
                                                {row.after}
                                            </span>
                                        </p>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </section>

                    {/* How it is built */}
                    <section className="section-pad bg-muted">
                        <div className="container-shell grid gap-12 lg:grid-cols-[1fr_1.5fr] lg:gap-20">
                            <div className="reveal lg:sticky lg:top-28 lg:self-start">
                                <h2 className="section-heading">How it is built</h2>
                                <p className="section-copy mt-4">The proof is public. The personal details are not.</p>
                            </div>
                            <dl className="grid gap-x-12 gap-y-10 sm:grid-cols-2">
                                {architecture.map((item, i) => (
                                    <div key={item.title} className="reveal" style={revealDelay(i % 2)}>
                                        <item.icon className="h-6 w-6 text-gold" />
                                        <dt className="mt-4 text-lg font-semibold text-foreground">{item.title}</dt>
                                        <dd className="mt-2 leading-7 text-muted-foreground">{item.description}</dd>
                                    </div>
                                ))}
                            </dl>
                        </div>
                    </section>

                    {/* Why Stellar */}
                    <section className="section-pad">
                        <div className="container-shell grid items-center gap-12 lg:grid-cols-[1.3fr_1fr] lg:gap-20">
                            <div>
                                <h2 className="reveal section-heading">A record that does not depend on us</h2>
                                <p className="reveal section-copy mt-4">
                                    Stellar is a public network run by independent organizations around the world, so
                                    nobody has to take Acredia’s word for a credential.
                                </p>
                                <ul className="mt-8 space-y-4">
                                    {[
                                        'A credential is final about five seconds after it is signed',
                                        'The cost of recording each one is low and predictable',
                                        'No mining, so little energy is used',
                                        'Anyone can look up a record with a public explorer',
                                    ].map((point) => (
                                        <li key={point} className="reveal flex items-start gap-3 text-foreground">
                                            <Check className="mt-0.5 h-5 w-5 shrink-0 text-success" />
                                            {point}
                                        </li>
                                    ))}
                                </ul>
                            </div>
                            <Globe className="reveal mx-auto w-full max-w-[22rem] lg:max-w-[26rem]" />
                        </div>
                    </section>

                    <ClosingCta
                        title="See it for yourself"
                        description="Check a credential now, or ask for access for your institution."
                        primary={{ label: 'Request access', href: '/contact' }}
                    />
                </main>

            <SiteFooter />
        </div>
        </PageTransition>
    );
}
