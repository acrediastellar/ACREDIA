import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SiteLink } from '@/components/marketing/SiteLink';

interface ClosingCtaProps {
    title: string;
    description: string;
    primary: { label: string; href: string };
}

/** The last section of a public page: one main action, and checking a credential. */
export function ClosingCta({ title, description, primary }: ClosingCtaProps) {
    return (
        <section className="relative isolate overflow-clip bg-brand-mesh">
            <div aria-hidden="true" className="cta-rosette" />
            <div className="container-shell flex flex-col gap-8 py-16 sm:py-20 lg:flex-row lg:items-center lg:justify-between">
                <div className="reveal max-w-2xl">
                    <h2 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">{title}</h2>
                    <p className="mt-4 text-lg leading-8 text-white/80">{description}</p>
                </div>
                <div className="reveal flex shrink-0 flex-col gap-3 sm:flex-row">
                    <Button asChild size="xl" variant="gold">
                        <SiteLink href={primary.href}>
                            {primary.label}
                            <ArrowRight className="h-5 w-5" />
                        </SiteLink>
                    </Button>
                    <Button asChild size="xl" variant="onNavy">
                        <SiteLink href="/verify">Verify a credential</SiteLink>
                    </Button>
                </div>
            </div>
        </section>
    );
}
