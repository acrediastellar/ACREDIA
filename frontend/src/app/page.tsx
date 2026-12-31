import type { Metadata } from 'next';
import { createHash } from 'node:crypto';
import { ArrowRight, Building2, ChevronDown, FileSearch, GraduationCap, Link2, Lock, ShieldCheck, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CertificateScene } from '@/components/marketing/CertificateScene';
import { ClosingCta } from '@/components/marketing/ClosingCta';
import { Globe } from '@/components/marketing/Globe';
import { PageHero } from '@/components/marketing/PageHero';
import { PageTransition } from '@/components/marketing/PageTransition';
import { QrMark } from '@/components/marketing/QrMark';
import { SiteFooter } from '@/components/marketing/SiteFooter';
import { SiteLink } from '@/components/marketing/SiteLink';
import { SiteNavbar } from '@/components/marketing/SiteNavbar';
import { TamperDemo } from '@/components/marketing/TamperDemo';
import { revealDelay } from '@/components/marketing/reveal';
import { fingerprintText, SAMPLE_CREDENTIAL } from '@/lib/sampleFingerprint';
import { getSiteUrl } from '@/lib/siteUrl';
import { pageMetadata, SITE_DESCRIPTION, SITE_TITLE } from '@/lib/pageMetadata';

export const metadata: Metadata = pageMetadata({
    title: { absolute: SITE_TITLE },
    description: SITE_DESCRIPTION,
    path: '/',
    card: 'own',
});

const steps = [
    {
        icon: Upload,
        title: 'The institution issues it',
        description:
            'Staff enter the details, or import a whole class from a spreadsheet, and approve. A fingerprint of each credential goes on the public record.',
    },
    {
        icon: Link2,
        title: 'The graduate shares it',
        description:
            'It appears in their own account. They send a link or a QR code to whoever needs to see it. No wallet or app is needed.',
    },
    {
        icon: ShieldCheck,
        title: 'Anyone checks it',
        description:
            'An employer or university opens the link and sees in seconds whether it is genuine and still valid. No account, no fee.',
    },
];

const publicRecord = [
    ['Token ID', '1024'],
    ['Issued by', 'The institution’s Stellar address'],
    ['Issued to', 'The graduate’s wallet address, only if they linked one'],
    ['Issued on', '15 June 2026'],
    ['Valid until', 'No expiry'],
    ['Status', 'Valid'],
    ['Fingerprint', '9f2c 71e0 … 4b8d'],
];

const privateDetails = [
    'The graduate’s name',
    'What they studied',
    'Grades and results',
    'The certificate document',
];

const audiences = [
    {
        icon: Building2,
        title: 'Institutions',
        description:
            'Issue one credential or a whole class. Revoke one that was issued by mistake. Answer fewer requests to confirm a degree.',
        href: '/solutions/institutions',
        cta: 'See how institutions use it',
    },
    {
        icon: GraduationCap,
        title: 'Graduates',
        description:
            'Keep every credential in one place and share it for a job, a visa or further study, even if your institution closes.',
        href: '/solutions/students',
        cta: 'See how graduates use it',
    },
    {
        icon: FileSearch,
        title: 'Employers and universities',
        description:
            'Check a credential yourself in seconds instead of writing to a registrar in another time zone and waiting.',
        href: '/verify',
        cta: 'Check a credential',
    },
];

const worldwide = [
    {
        title: 'Nothing to install',
        description: 'A check runs in any modern web browser, on a phone or a computer.',
    },
    {
        title: 'Open at every hour',
        description: 'The answer comes from a public record, so nobody waits for an office to open.',
    },
    {
        title: 'Not tied to one country',
        description: 'Stellar is a public network run by independent organizations around the world.',
    },
    {
        title: 'Fits into your own systems',
        description: 'Check credentials from your software with the public API, or add a verify button to your website.',
    },
];

const questions = [
    {
        question: 'Do I need cryptocurrency or a wallet?',
        answer: 'Not to check a credential, and not to receive one. Only the institution that issues credentials uses a Stellar wallet, to approve them.',
    },
    {
        question: 'Can people see my name or grades on the blockchain?',
        answer: 'No. The public record holds a fingerprint, dates and a status. Your name, results and documents are kept in private storage, and only people with your share link can see them.',
    },
    {
        question: 'What happens if my institution closes?',
        answer: 'The public record stays on the Stellar network, so your credential can still be checked against it.',
    },
    {
        question: 'Which countries can use Acredia?',
        answer: 'Anyone can check a credential from anywhere. Institutions in any country can ask for access. We check each one before it can issue.',
    },
    {
        question: 'How much does it cost?',
        answer: 'Checking a credential is free. To issue credentials, contact us and tell us about your institution.',
    },
];

function VerifyForm() {
    return (
        // A plain form: it works before, and without, JavaScript.
        <form action="/verify" method="get" className="mt-7 max-w-md">
            <label htmlFor="hero-token" className="text-sm font-medium text-white/85">
                Have a token ID? Check it now
            </label>
            <div className="mt-2 flex gap-2 rounded-xl border border-white/25 bg-white/10 p-1.5 transition-colors focus-within:border-[var(--gold-400)]">
                <input
                    id="hero-token"
                    name="token"
                    inputMode="numeric"
                    pattern="[0-9]+"
                    title="A token ID contains digits only"
                    required
                    autoComplete="off"
                    placeholder="For example, 1"
                    className="min-w-0 flex-1 bg-transparent px-3 text-base text-white outline-none placeholder:text-white/65"
                />
                <Button type="submit" size="lg" className="bg-white text-primary hover:bg-white/90">
                    Verify
                </Button>
            </div>
        </form>
    );
}

export default function Home() {
    const recorded = createHash('sha256').update(fingerprintText(SAMPLE_CREDENTIAL)).digest('hex');

    return (
        <PageTransition>
        <div className="min-h-dvh bg-background text-foreground">
            <SiteNavbar />

                <main id="main">
                    <PageHero
                        size="large"
                        title={
                            <>
                                Credentials <span className="text-[var(--gold-400)]">anyone can check,</span> anywhere.
                            </>
                        }
                        description="Institutions issue degrees and certificates on Acredia. Graduates share them with a link. Employers and universities in any country confirm them in seconds."
                        actions={
                            <>
                                <div className="flex flex-col gap-3 sm:flex-row">
                                    <Button asChild size="xl" variant="gold">
                                        <SiteLink href="/contact">
                                            Request access
                                            <ArrowRight className="h-5 w-5" />
                                        </SiteLink>
                                    </Button>
                                    <Button asChild size="xl" variant="onNavy">
                                        <a href="#how-it-works">See how it works</a>
                                    </Button>
                                </div>
                                <VerifyForm />
                            </>
                        }
                        visual={
                            <CertificateScene
                                qr={
                                    <QrMark
                                        value={`${getSiteUrl()}/verify`}
                                        label="QR code that opens the Acredia verification page"
                                        className="h-16 w-16 sm:h-20 sm:w-20"
                                    />
                                }
                            />
                        }
                    />

                    {/* How it works */}
                    <section id="how-it-works" className="section-pad">
                        <div className="container-shell">
                            <h2 className="reveal section-heading max-w-2xl">From graduation day to a new job, in three steps</h2>
                            <div className="relative mt-14">
                                <div aria-hidden="true" className="draw-line absolute left-0 right-[16%] top-7 hidden h-0.5 bg-[var(--gold-500)] md:block" />
                                <ol className="grid gap-10 md:grid-cols-3 md:gap-12">
                                    {steps.map((step, i) => (
                                        <li key={step.title} className="reveal relative flex gap-5 md:block" style={revealDelay(i)}>
                                            <span className="relative flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-primary text-[var(--gold-400)] ring-8 ring-background">
                                                <step.icon className="h-6 w-6" />
                                            </span>
                                            <div>
                                                <h3 className="text-xl font-semibold text-foreground md:mt-7">
                                                    {i + 1}. {step.title}
                                                </h3>
                                                <p className="mt-2 leading-7 text-muted-foreground">{step.description}</p>
                                            </div>
                                        </li>
                                    ))}
                                </ol>
                            </div>
                        </div>
                    </section>

                    {/* Tamper demo */}
                    <section className="section-pad bg-muted">
                        <div className="container-shell">
                            <div className="reveal max-w-2xl">
                                <h2 className="section-heading">Try to fake one</h2>
                                <p className="section-copy mt-4">
                                    Every credential has a fingerprint, worked out from its contents. Change one
                                    character and the fingerprint is completely different, so an edited copy gives
                                    itself away.
                                </p>
                            </div>
                            <div className="reveal mt-10">
                                <TamperDemo issued={SAMPLE_CREDENTIAL} recorded={recorded} />
                            </div>
                        </div>
                    </section>

                    {/* Public and private */}
                    <section className="section-pad">
                        <div className="container-shell grid gap-12 lg:grid-cols-[1fr_1.3fr] lg:gap-20">
                            <div className="reveal lg:sticky lg:top-28 lg:self-start">
                                <h2 className="section-heading">The proof is public. The person is not.</h2>
                                <p className="section-copy mt-4">
                                    A blockchain record can be read by everyone and cannot be erased. That is right for
                                    proof and wrong for personal details, so Acredia keeps the two apart.
                                </p>
                            </div>
                            <div className="space-y-6">
                                <div className="reveal rounded-3xl bg-primary p-6 text-white sm:p-9">
                                    <h3 className="text-lg font-semibold text-white">On the public record</h3>
                                    <dl className="mt-5 divide-y divide-white/15">
                                        {publicRecord.map(([label, value]) => (
                                            <div key={label} className="grid gap-x-6 gap-y-0.5 py-3 sm:grid-cols-[10rem_1fr]">
                                                <dt className="text-sm text-white/75">{label}</dt>
                                                <dd className="text-sm">{value}</dd>
                                            </div>
                                        ))}
                                    </dl>
                                    <p className="mt-4 text-xs text-white/75">Example values</p>
                                </div>
                                <div className="reveal rounded-3xl border border-border bg-card p-6 sm:p-9">
                                    <h3 className="text-lg font-semibold text-foreground">Kept private</h3>
                                    <ul className="mt-5 grid gap-4 sm:grid-cols-2">
                                        {privateDetails.map((detail) => (
                                            <li key={detail} className="flex items-center gap-3 text-sm text-foreground">
                                                <Lock className="h-4 w-4 shrink-0 text-gold" />
                                                {detail}
                                            </li>
                                        ))}
                                    </ul>
                                    <p className="mt-6 text-sm leading-6 text-muted-foreground">
                                        Only the institution, the graduate, and people the graduate gives a share link to
                                        can see these.
                                    </p>
                                </div>
                            </div>
                        </div>
                    </section>

                    {/* Audiences */}
                    <section className="section-pad border-t border-border">
                        <div className="container-shell">
                            <h2 className="reveal section-heading max-w-2xl">One credential, useful to everyone who touches it</h2>
                            <ul className="mt-10 divide-y divide-border border-y border-border">
                                {audiences.map((audience) => (
                                    <li key={audience.title} className="reveal">
                                        <SiteLink
                                            href={audience.href}
                                            className="group grid gap-x-10 gap-y-3 py-8 transition-colors md:grid-cols-[18rem_1fr_auto] md:items-center"
                                        >
                                            <h3 className="flex items-center gap-4 text-xl font-semibold text-foreground">
                                                <audience.icon className="h-6 w-6 shrink-0 text-gold" />
                                                {audience.title}
                                            </h3>
                                            <p className="max-w-xl leading-7 text-muted-foreground">{audience.description}</p>
                                            <span className="inline-flex items-center gap-2 text-sm font-semibold text-primary md:w-60 md:justify-end">
                                                {audience.cta}
                                                <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-1.5" />
                                            </span>
                                        </SiteLink>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    </section>

                    {/* Worldwide */}
                    <section className="section-pad bg-muted">
                        <div className="container-shell grid items-center gap-12 lg:grid-cols-[1fr_1.2fr] lg:gap-20">
                            <Globe className="reveal mx-auto w-full max-w-[22rem] lg:max-w-[28rem]" />
                            <div>
                                <h2 className="reveal section-heading">The same answer in every country</h2>
                                <p className="reveal section-copy mt-4">
                                    Graduates move. Their proof should move with them, without a stamp, a courier or a
                                    phone call to the other side of the world.
                                </p>
                                <dl className="mt-10 grid gap-x-10 gap-y-8 sm:grid-cols-2">
                                    {worldwide.map((item, i) => (
                                        <div key={item.title} className="reveal" style={revealDelay(i % 2)}>
                                            <dt className="font-semibold text-foreground">{item.title}</dt>
                                            <dd className="mt-1.5 leading-7 text-muted-foreground">{item.description}</dd>
                                        </div>
                                    ))}
                                </dl>
                            </div>
                        </div>
                    </section>

                    {/* Questions */}
                    <section className="section-pad">
                        <div className="container-shell grid gap-10 lg:grid-cols-[1fr_1.6fr] lg:gap-20">
                            <div className="reveal">
                                <h2 className="section-heading">Common questions</h2>
                                <p className="mt-4 leading-7 text-muted-foreground">
                                    Something else?{' '}
                                    <SiteLink href="/contact" className="font-medium text-primary underline underline-offset-4">
                                        Ask us
                                    </SiteLink>
                                    .
                                </p>
                            </div>
                            <div className="reveal divide-y divide-border border-y border-border">
                                {questions.map((item) => (
                                    <details key={item.question} className="faq-item group">
                                        <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-5 text-lg font-medium text-foreground">
                                            {item.question}
                                            <ChevronDown className="h-5 w-5 shrink-0 text-gold transition-transform duration-300 group-open:rotate-180" />
                                        </summary>
                                        <p className="max-w-2xl pb-6 leading-7 text-muted-foreground">{item.answer}</p>
                                    </details>
                                ))}
                            </div>
                        </div>
                    </section>

                    <ClosingCta
                        title="Give your graduates proof that travels"
                        description="Tell us about your institution. We check it, set you up, and help you issue your first credential."
                        primary={{ label: 'Request access', href: '/contact' }}
                    />
                </main>

            <SiteFooter />
        </div>
        </PageTransition>
    );
}
