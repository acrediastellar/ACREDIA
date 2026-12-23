import type { Metadata } from 'next';
import Link from 'next/link';
import Image from 'next/image';
import {
    ArrowRight,
    Award,
    Building2,
    CheckCircle2,
    Fingerprint,
    Globe2,
    GraduationCap,
    Lock,
    QrCode,
    ShieldCheck,
    Sparkles,
    Zap,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SiteNavbar } from '@/components/marketing/SiteNavbar';
import { SiteFooter } from '@/components/marketing/SiteFooter';
import { revealDelay } from '@/components/marketing/reveal';
import { pageMetadata, SITE_DESCRIPTION, SITE_TITLE } from '@/lib/pageMetadata';

export const metadata: Metadata = pageMetadata({
    title: { absolute: SITE_TITLE },
    description: SITE_DESCRIPTION,
    path: '/',
    card: 'own',
});

const heroStats = [
    { value: 'Seconds', label: 'To check a credential' },
    { value: 'Free', label: 'For anyone to verify' },
    { value: 'No account', label: 'Needed to verify' },
];

const steps = [
    {
        icon: Building2,
        step: '01',
        title: 'Institutions issue',
        description:
            'A verified institution records each credential’s fingerprint on Stellar. The document itself stays private.',
    },
    {
        icon: GraduationCap,
        step: '02',
        title: 'Students own',
        description:
            'Each credential is issued to the graduate’s own wallet. They see it in their dashboard and choose who to share it with.',
    },
    {
        icon: QrCode,
        step: '03',
        title: 'Anyone verifies',
        description:
            'An employer scans a QR code or opens a link and sees within seconds whether the credential is genuine and still valid.',
    },
];

const features = [
    {
        icon: ShieldCheck,
        title: 'Tamper-proof by design',
        description:
            'Each credential’s fingerprint is recorded on the Stellar blockchain, so any change to the details is detected.',
    },
    {
        icon: Zap,
        title: 'Instant verification',
        description:
            'Check a credential from a QR code, a link or its token ID, from anywhere, without an account.',
    },
    {
        icon: Award,
        title: 'Owned by students',
        description:
            'A credential is issued to the graduate’s wallet. The record stays on the blockchain even if the institution closes.',
    },
    {
        icon: Fingerprint,
        title: 'Private by default',
        description:
            'Names, grades and documents never go on the blockchain. Only people the graduate gives a share link to can see them.',
    },
    {
        icon: Globe2,
        title: 'Fast and low-cost',
        description:
            'Stellar confirms a credential in seconds and costs a fraction of printing and posting a certificate.',
    },
    {
        icon: Lock,
        title: 'Institution controls',
        description:
            'Only institutions Acredia has checked can issue. They can revoke a credential issued by mistake.',
    },
];


export default function Home() {
    return (
        <div className="min-h-dvh bg-background text-foreground">
            <SiteNavbar />

            <main id="main">
                {/* ── Hero ─────────────────────────────────────────────── */}
                <section className="relative overflow-hidden bg-app-wash">
                    <div className="container-shell relative grid items-center gap-12 py-16 sm:py-20 lg:grid-cols-2 lg:gap-8 lg:py-28">
                        <div className="max-w-xl">
                            <span className="badge-gold">
                                <Sparkles className="h-3.5 w-3.5" />
                                Academic credentials on Stellar
                            </span>

                            <h1 className="mt-6 text-4xl font-bold leading-[1.08] tracking-tight text-foreground sm:text-5xl lg:text-6xl">
                                Tamper-proof credentials,{' '}
                                <span className="text-gradient-gold">verifiable by anyone.</span>
                            </h1>

                            <p className="mt-6 text-lg leading-8 text-muted-foreground">
                                Institutions issue academic credentials recorded on the Stellar
                                blockchain. Students share them with a link, and employers check
                                them in seconds.
                            </p>

                            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                                <Button asChild size="xl">
                                    <Link href="/contact">
                                        Request access
                                        <ArrowRight className="h-5 w-5" />
                                    </Link>
                                </Button>
                                <Button asChild size="xl" variant="outline">
                                    <Link href="/verify">
                                        <QrCode className="h-5 w-5" />
                                        Verify a credential
                                    </Link>
                                </Button>
                            </div>

                            <dl className="mt-12 grid grid-cols-3 gap-4 border-t border-border pt-8">
                                {heroStats.map((stat) => (
                                    <div key={stat.label}>
                                        <dd className="text-2xl font-bold text-foreground sm:text-3xl">
                                            {stat.value}
                                        </dd>
                                        <dt className="mt-1 text-xs text-muted-foreground sm:text-sm">
                                            {stat.label}
                                        </dt>
                                    </div>
                                ))}
                            </dl>
                        </div>

                        {/* Hero visual */}
                        <div className="relative mx-auto w-full max-w-[260px] sm:max-w-xs lg:ml-auto lg:mr-0 lg:max-w-md">
                            <Image
                                src="/auth-illustration.png"
                                alt="Students holding verified academic credentials secured on the Stellar blockchain"
                                width={960}
                                height={1130}
                                priority
                                className="h-auto w-full"
                            />
                        </div>
                    </div>
                </section>

                {/* ── How it works ─────────────────────────────────────── */}
                <section className="section-pad">
                    <div className="container-shell">
                        <div className="reveal mx-auto max-w-2xl text-center">
                            <span className="eyebrow justify-center">How it works</span>
                            <h2 className="section-heading mt-3">
                                From issuance to verification in three steps
                            </h2>
                            <p className="section-copy mx-auto mt-4 text-center">
                                One flow connects institutions, students, and the people who need to
                                check a credential.
                            </p>
                        </div>

                        <div className="mt-14 grid gap-6 md:grid-cols-3">
                            {steps.map((step, i) => (
                                <div
                                    key={step.title}
                                    className="reveal relative rounded-2xl border border-border bg-card p-7 shadow-sm transition-shadow hover:shadow-md"
                                    style={revealDelay(i)}
                                >
                                    <span className="text-sm font-bold text-gold">{step.step}</span>
                                    <div className="mt-4 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
                                        <step.icon className="h-6 w-6" />
                                    </div>
                                    <h3 className="mt-5 text-lg font-semibold text-foreground">
                                        {step.title}
                                    </h3>
                                    <p className="mt-2 text-sm leading-6 text-muted-foreground">
                                        {step.description}
                                    </p>
                                </div>
                            ))}
                        </div>
                    </div>
                </section>

                {/* ── Features ─────────────────────────────────────────── */}
                <section className="section-pad bg-secondary/40">
                    <div className="container-shell">
                        <div className="reveal mx-auto max-w-2xl text-center">
                            <span className="eyebrow justify-center">Why Acredia</span>
                            <h2 className="section-heading mt-3">
                                Built for trust at every step
                            </h2>
                            <p className="section-copy mx-auto mt-4 text-center">
                                What makes a credential on Acredia hard to fake and easy to check.
                            </p>
                        </div>

                        <div className="mt-14 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                            {features.map((feature, i) => (
                                <div
                                    key={feature.title}
                                    className="reveal group rounded-2xl border border-border bg-card p-7 shadow-sm transition-all hover:-translate-y-0.5 hover:border-primary/20 hover:shadow-md"
                                    style={revealDelay(i % 3)}
                                >
                                    <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                                        <feature.icon className="h-6 w-6" />
                                    </div>
                                    <h3 className="mt-5 text-lg font-semibold text-foreground">
                                        {feature.title}
                                    </h3>
                                    <p className="mt-2 text-sm leading-6 text-muted-foreground">
                                        {feature.description}
                                    </p>
                                </div>
                            ))}
                        </div>
                    </div>
                </section>

                {/* ── Audience split ───────────────────────────────────── */}
                <section className="section-pad">
                    <div className="container-shell grid gap-6 lg:grid-cols-2">
                        {[
                            {
                                icon: Building2,
                                eyebrow: 'For institutions',
                                title: 'Issue credentials your graduates can rely on',
                                points: [
                                    'Issue one credential, or a whole class from a spreadsheet',
                                    'Revoke a credential that was issued by mistake',
                                    'Fewer phone calls and emails asking you to confirm a degree',
                                ],
                                href: '/solutions/institutions',
                                cta: 'Explore for institutions',
                            },
                            {
                                icon: GraduationCap,
                                eyebrow: 'For students',
                                title: 'Keep and share what you have earned',
                                points: [
                                    'See all your credentials in one dashboard',
                                    'Share a link or QR code that anyone can check',
                                    'Prove a credential even if the institution closes',
                                ],
                                href: '/solutions/students',
                                cta: 'Explore for students',
                            },
                        ].map((card) => (
                            <div
                                key={card.eyebrow}
                                className="reveal flex flex-col rounded-3xl border border-border bg-card p-8 shadow-sm sm:p-10"
                            >
                                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
                                    <card.icon className="h-6 w-6" />
                                </div>
                                <span className="eyebrow mt-6">{card.eyebrow}</span>
                                <h3 className="mt-2 text-2xl font-semibold text-foreground">
                                    {card.title}
                                </h3>
                                <ul className="mt-6 space-y-3">
                                    {card.points.map((point) => (
                                        <li key={point} className="flex items-start gap-3">
                                            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" />
                                            <span className="text-sm text-muted-foreground">
                                                {point}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                                <div className="mt-8 pt-2">
                                    <Button asChild variant="outline">
                                        <Link href={card.href}>
                                            {card.cta}
                                            <ArrowRight className="h-4 w-4" />
                                        </Link>
                                    </Button>
                                </div>
                            </div>
                        ))}
                    </div>
                </section>

                {/* ── Final CTA ────────────────────────────────────────── */}
                <section className="pb-20 sm:pb-24">
                    <div className="container-shell">
                        <div className="reveal relative overflow-hidden rounded-3xl bg-brand-mesh px-6 py-16 text-center sm:px-12">
                            <div className="relative mx-auto max-w-2xl">
                                <h2 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">
                                    Ready to issue credentials people can trust?
                                </h2>
                                <p className="mx-auto mt-4 max-w-xl text-lg text-white/75">
                                    Ask us for access for your institution. Verifying a credential is
                                    free and needs no account.
                                </p>
                                <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
                                    <Button asChild size="xl" variant="gold">
                                        <Link href="/contact">
                                            Request access
                                            <ArrowRight className="h-5 w-5" />
                                        </Link>
                                    </Button>
                                    <Button
                                        asChild
                                        size="xl"
                                        variant="outline"
                                        className="border-white/25 bg-white/5 text-white hover:bg-white/10 hover:text-white"
                                    >
                                        <Link href="/verify">Verify a credential</Link>
                                    </Button>
                                </div>
                            </div>
                        </div>
                    </div>
                </section>
            </main>

            <SiteFooter />
        </div>
    );
}
