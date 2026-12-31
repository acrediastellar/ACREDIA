import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ClosingCta } from '@/components/marketing/ClosingCta';
import { PageHero } from '@/components/marketing/PageHero';
import { PageTransition } from '@/components/marketing/PageTransition';
import { SiteFooter } from '@/components/marketing/SiteFooter';
import { SiteLink } from '@/components/marketing/SiteLink';
import { SiteNavbar } from '@/components/marketing/SiteNavbar';
import { revealDelay } from '@/components/marketing/reveal';

interface Item {
    icon: LucideIcon;
    title: string;
    description: string;
}

export interface SolutionPageProps {
    title: string;
    description: string;
    visual: ReactNode;
    primaryCta: { label: string; href: string };
    featuresTitle: string;
    features: Item[];
    stepsTitle: string;
    steps: { title: string; description: string }[];
    benefitsTitle: string;
    benefits: Item[];
    ctaTitle: string;
    ctaDescription: string;
}

export function SolutionPage({
    title,
    description,
    visual,
    primaryCta,
    featuresTitle,
    features,
    stepsTitle,
    steps,
    benefitsTitle,
    benefits,
    ctaTitle,
    ctaDescription,
}: SolutionPageProps) {
    return (
        <PageTransition>
        <div className="min-h-dvh bg-background text-foreground">
            <SiteNavbar />

                <main id="main">
                    <PageHero
                        title={title}
                        description={description}
                        visual={visual}
                        actions={
                            <div className="flex flex-col gap-3 sm:flex-row">
                                <Button asChild size="xl" variant="gold">
                                    <SiteLink href={primaryCta.href}>
                                        {primaryCta.label}
                                        <ArrowRight className="h-5 w-5" />
                                    </SiteLink>
                                </Button>
                                {primaryCta.href !== '/auth/login' && (
                                    <Button asChild size="xl" variant="onNavy">
                                        <SiteLink href="/auth/login">Sign in</SiteLink>
                                    </Button>
                                )}
                            </div>
                        }
                    />

                    {/* Features */}
                    <section className="section-pad">
                        <div className="container-shell">
                            <h2 className="reveal section-heading max-w-2xl">{featuresTitle}</h2>
                            <dl className="mt-12 grid gap-x-12 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
                                {features.map((feature, i) => (
                                    <div key={feature.title} className="reveal border-t border-border pt-6" style={revealDelay(i % 3)}>
                                        <dt className="flex items-center gap-3 text-lg font-semibold text-foreground">
                                            <feature.icon className="h-5 w-5 shrink-0 text-gold" />
                                            {feature.title}
                                        </dt>
                                        <dd className="mt-2 leading-7 text-muted-foreground">{feature.description}</dd>
                                    </div>
                                ))}
                            </dl>
                        </div>
                    </section>

                    {/* Steps */}
                    <section className="section-pad bg-muted">
                        <div className="container-shell grid gap-12 lg:grid-cols-[1fr_1.4fr] lg:gap-20">
                            <h2 className="reveal section-heading lg:sticky lg:top-28 lg:self-start">{stepsTitle}</h2>
                            <ol className="relative space-y-12 border-l-2 border-[var(--gold-400)] pl-8 sm:pl-12">
                                {steps.map((step, i) => (
                                    <li key={step.title} className="reveal relative">
                                        <span
                                            aria-hidden="true"
                                            className="absolute -left-[calc(2rem+1.3rem)] flex h-10 w-10 items-center justify-center rounded-full bg-primary font-bold text-white ring-8 ring-muted sm:-left-[calc(3rem+1.3rem)]"
                                        >
                                            {i + 1}
                                        </span>
                                        <h3 className="pt-1 text-xl font-semibold text-foreground">{step.title}</h3>
                                        <p className="mt-2 max-w-xl leading-7 text-muted-foreground">{step.description}</p>
                                    </li>
                                ))}
                            </ol>
                        </div>
                    </section>

                    {/* Benefits */}
                    <section className="section-pad">
                        <div className="container-shell">
                            <h2 className="reveal section-heading max-w-2xl">{benefitsTitle}</h2>
                            <div className="mt-12 grid gap-px overflow-clip rounded-3xl border border-border bg-border sm:grid-cols-2">
                                {benefits.map((benefit) => (
                                    <div key={benefit.title} className="bg-card p-7 sm:p-9">
                                        <div className="reveal">
                                            <benefit.icon className="h-6 w-6 text-gold" />
                                            <h3 className="mt-4 text-lg font-semibold text-foreground">{benefit.title}</h3>
                                            <p className="mt-2 leading-7 text-muted-foreground">{benefit.description}</p>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </section>

                    <ClosingCta title={ctaTitle} description={ctaDescription} primary={primaryCta} />
                </main>

            <SiteFooter />
        </div>
        </PageTransition>
    );
}
