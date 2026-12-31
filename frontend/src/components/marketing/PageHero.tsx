import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface PageHeroProps {
    title: ReactNode;
    description: ReactNode;
    /** Buttons or a form under the description. */
    actions?: ReactNode;
    /** Shown beside the text on wide screens and under it on narrow ones. */
    visual?: ReactNode;
    size?: 'default' | 'large';
}

/** The navy band that opens a public page, with the engraved rosette behind it. */
export function PageHero({ title, description, actions, visual, size = 'default' }: PageHeroProps) {
    const large = size === 'large';
    return (
        <section className="relative isolate overflow-clip bg-brand-mesh text-white">
            <div aria-hidden="true" className="hero-rosette" />
            <div
                className={cn(
                    'container-shell grid grid-cols-1 items-center gap-12',
                    visual && 'lg:grid-cols-[1.05fr_1fr] lg:gap-16',
                    large ? 'py-16 sm:py-20 lg:py-28' : 'py-14 sm:py-18 lg:py-22',
                )}
            >
                <div className={visual ? 'max-w-xl' : 'max-w-3xl'}>
                    <h1
                        className={cn(
                            'font-bold tracking-[-0.03em] text-white',
                            large ? 'text-[2.6rem] sm:text-[3.75rem] lg:text-[4.1rem]' : 'text-[2.25rem] sm:text-[3rem] lg:text-[3.4rem]',
                            // After the size: tailwind-merge drops a line height set before it.
                            'leading-[1.06]',
                        )}
                    >
                        {title}
                    </h1>
                    <p className="mt-6 max-w-[34rem] text-lg leading-8 text-white/80">{description}</p>
                    {actions && <div className="mt-9">{actions}</div>}
                </div>
                {visual}
            </div>
        </section>
    );
}
