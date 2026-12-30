import Link from 'next/link';
import {
    ArrowRight,
    Boxes,
    Database,
    FileWarning,
    KeyRound,
    Layers,
    ShieldCheck,
    Sparkles,
    Zap,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SiteNavbar } from '@/components/marketing/SiteNavbar';
import { SiteFooter } from '@/components/marketing/SiteFooter';
import { revealDelay } from '@/components/marketing/reveal';

const problems = [
    'Paper and PDF credentials are easy to forge or alter',
    'Verifying a degree can take days of manual back-and-forth',
    'Records are lost when a portal shuts down or a student loses access',
    'A record in one private database can be changed without anyone noticing',
];

const solutions = [
    'Each credential’s fingerprint is on the Stellar blockchain, so any change is detected',
    'Anyone can check a credential in seconds from a link or QR code',
    'Students share their credentials themselves, and need no wallet or app',
    'The public record remains even if an institution or Acredia closes',
];

const architecture = [
    {
        icon: Layers,
        title: 'Stellar Network',
        description:
            'A public blockchain, running since 2014, that confirms transactions in about five seconds without mining.',
    },
    {
        icon: Boxes,
        title: 'Smart Contract',
        description:
            'One contract on Stellar decides who may issue, records each credential, and marks the ones that are revoked.',
    },
    {
        icon: Database,
        title: 'Private Document Storage',
        description:
            'Documents are kept in private storage. Their fingerprint is part of the public record, so anyone with a share link can confirm a document is the one that was issued.',
    },
    {
        icon: KeyRound,
        title: 'Access Control',
        description:
            'Acredia checks each institution before its wallet can issue. Every change to issuing rights is public on the blockchain.',
    },
];

const stats = [
    { value: 'About 5s', label: 'To record a credential' },
    { value: 'Free', label: 'To verify one' },
    { value: 'Private', label: 'Names and documents' },
    { value: '24/7', label: 'Public record' },
];

export default function AboutPage() {
    return (
        <div className="min-h-dvh bg-background text-foreground">
            <SiteNavbar />

            <main>
                {/* Hero */}
                <section className="bg-app-wash">
                    <div className="container-shell py-16 text-center sm:py-24">
                        <div className="mx-auto max-w-3xl">
                            <span className="badge-gold">
                                <Sparkles className="h-3.5 w-3.5" />
                                Our mission
                            </span>
                            <h1 className="mt-6 text-4xl font-bold leading-[1.1] tracking-tight sm:text-5xl lg:text-6xl">
                                Building trust in{' '}
                                <span className="text-gradient-gold">academic credentials.</span>
                            </h1>
                            <p className="mx-auto mt-6 max-w-2xl text-lg leading-8 text-muted-foreground">
                                Acredia lets institutions record academic credentials on the Stellar
                                blockchain, so a graduate can prove a qualification and an employer
                                can check it without calling the institution.
                            </p>
                        </div>
                    </div>
                </section>

                {/* Stats band */}
                <section className="border-y border-border bg-muted">
                    <div className="container-shell grid grid-cols-2 gap-8 py-10 sm:grid-cols-4">
                        {stats.map((stat, i) => (
                            <div
                                key={stat.label}
                                className="reveal text-center"
                                style={revealDelay(i)}
                            >
                                <p className="text-3xl font-bold text-foreground">{stat.value}</p>
                                <p className="mt-1 text-sm text-muted-foreground">{stat.label}</p>
                            </div>
                        ))}
                    </div>
                </section>

                {/* Problem / Solution */}
                <section className="section-pad">
                    <div className="container-shell grid gap-6 lg:grid-cols-2">
                        <div className="reveal rounded-3xl border border-border bg-card p-8 shadow-sm sm:p-10">
                            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-destructive/10 text-destructive">
                                <FileWarning className="h-6 w-6" />
                            </div>
                            <h2 className="mt-6 text-2xl font-semibold text-foreground">
                                The problem today
                            </h2>
                            <ul className="mt-6 space-y-4">
                                {problems.map((item) => (
                                    <li key={item} className="flex items-start gap-3">
                                        <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-destructive" />
                                        <span className="text-sm leading-6 text-muted-foreground">
                                            {item}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </div>

                        <div
                            className="reveal rounded-3xl border border-border bg-card p-8 shadow-sm sm:p-10"
                            style={revealDelay(1)}
                        >
                            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-success/10 text-success">
                                <ShieldCheck className="h-6 w-6" />
                            </div>
                            <h2 className="mt-6 text-2xl font-semibold text-foreground">
                                The Acredia solution
                            </h2>
                            <ul className="mt-6 space-y-4">
                                {solutions.map((item) => (
                                    <li key={item} className="flex items-start gap-3">
                                        <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-success" />
                                        <span className="text-sm leading-6 text-muted-foreground">
                                            {item}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    </div>
                </section>

                {/* Architecture */}
                <section className="section-pad bg-muted">
                    <div className="container-shell">
                        <div className="reveal mx-auto max-w-2xl text-center">
                            <span className="eyebrow justify-center">Technology</span>
                            <h2 className="section-heading mt-3">How it is built</h2>
                            <p className="section-copy mx-auto mt-4 text-center">
                                The proof is public. The personal details are not.
                            </p>
                        </div>
                        <div className="mt-14 grid gap-6 sm:grid-cols-2">
                            {architecture.map((item, i) => (
                                <div
                                    key={item.title}
                                    className="reveal flex items-start gap-4 rounded-2xl border border-border bg-card p-7 shadow-sm"
                                    style={revealDelay(i % 2)}
                                >
                                    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                                        <item.icon className="h-6 w-6" />
                                    </span>
                                    <div>
                                        <h3 className="text-lg font-semibold text-foreground">
                                            {item.title}
                                        </h3>
                                        <p className="mt-1 text-sm leading-6 text-muted-foreground">
                                            {item.description}
                                        </p>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                </section>

                {/* Why Stellar */}
                <section className="section-pad">
                    <div className="container-shell">
                        <div className="reveal overflow-hidden rounded-3xl border border-border bg-card shadow-sm lg:grid lg:grid-cols-2">
                            <div className="bg-brand-mesh p-8 sm:p-12">
                                <span className="badge-gold">
                                    <Zap className="h-3.5 w-3.5" />
                                    Why Stellar
                                </span>
                                <h2 className="mt-6 text-3xl font-bold tracking-tight text-white">
                                    A record that does not depend on us
                                </h2>
                                <p className="mt-4 text-white/75">
                                    Stellar is a public network run by independent organizations
                                    around the world, so nobody has to take Acredia’s word for a
                                    credential.
                                </p>
                            </div>
                            <div className="p-8 sm:p-12">
                                <ul className="space-y-5">
                                    {[
                                        'A low, predictable cost for each credential',
                                        'A credential is final about five seconds after it is signed',
                                        'No mining, so little energy is used',
                                        'Anyone can look up a record with a public explorer',
                                    ].map((point) => (
                                        <li key={point} className="flex items-start gap-3">
                                            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-success" />
                                            <span className="text-sm text-muted-foreground">
                                                {point}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        </div>
                    </div>
                </section>

                {/* CTA */}
                <section className="pb-20 sm:pb-24">
                    <div className="container-shell">
                        <div className="reveal overflow-hidden rounded-3xl bg-brand-mesh px-6 py-16 text-center sm:px-12">
                            <div className="mx-auto max-w-2xl">
                                <h2 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">
                                    See it for yourself
                                </h2>
                                <p className="mx-auto mt-4 max-w-xl text-lg text-white/75">
                                    Verify a credential now, or ask for access for your
                                    institution.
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
