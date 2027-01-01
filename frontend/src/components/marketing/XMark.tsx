/** The X logo. Decorative: put the account name beside it as text. */
export function XMark({ className }: { className?: string }) {
    return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
            <path d="M18.9 2.2h3.4l-7.5 8.6 8.8 11.6h-6.9l-5.4-7-6.2 7H1.7l8-9.2L1.3 2.2h7.1l4.9 6.4 5.6-6.4Zm-1.2 18.2h1.9L6.4 4.1H4.4l13.3 16.3Z" />
        </svg>
    );
}
