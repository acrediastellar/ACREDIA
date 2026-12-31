interface OnThisPageProps {
    sections: { id: string; title: string }[];
}

/** Section links beside a long page. Hidden on narrow screens, where it would push the text down. */
export function OnThisPage({ sections }: OnThisPageProps) {
    return (
        <nav aria-label="On this page" className="hidden lg:sticky lg:top-24 lg:block lg:max-h-[calc(100dvh-7rem)] lg:self-start lg:overflow-y-auto">
            <p className="text-sm font-semibold text-foreground">On this page</p>
            <ul className="mt-3 border-l border-border">
                {sections.map((section) => (
                    <li key={section.id}>
                        <a
                            href={`#${section.id}`}
                            className="-ml-px block border-l border-transparent py-1.5 pl-4 text-sm text-muted-foreground transition-colors hover:border-[var(--gold-500)] hover:text-foreground"
                        >
                            {section.title}
                        </a>
                    </li>
                ))}
            </ul>
        </nav>
    );
}
