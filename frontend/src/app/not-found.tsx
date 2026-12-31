import Link from 'next/link';

/**
 * Next.js sends this screen's scripts with every page of the app, so it has no
 * navbar and no next/image: those cost every page up to 13 KB.
 */
export default function NotFound() {
    return (
        <main id="main" className="relative isolate flex min-h-dvh flex-col overflow-hidden bg-brand-mesh text-white">
            <div aria-hidden="true" className="hero-rosette" />
            <div className="container-shell py-8">
                <Link href="/" className="inline-flex items-center gap-2.5 text-lg font-bold tracking-tight">
                    <span aria-hidden="true" className="h-11 w-11 bg-[url(/logo.svg)] bg-contain bg-center bg-no-repeat" />
                    Acredia
                </Link>
            </div>
            <div className="container-shell my-auto pb-28">
                <h1 className="text-4xl font-bold tracking-[-0.03em] text-white sm:text-5xl">Page not found</h1>
                <p className="mt-6 max-w-xl text-lg leading-8 text-white/80">
                    This page does not exist, or it has moved. If you followed a link to a credential, ask the
                    person who sent it for a new one.
                </p>
                <div className="mt-9 flex flex-wrap items-center gap-x-8 gap-y-4 font-semibold">
                    <Link
                        href="/"
                        className="rounded-xl bg-[var(--gold-400)] px-7 py-3.5 text-[var(--navy-900)] transition-colors hover:bg-[var(--gold-500)]"
                    >
                        Go to the home page
                    </Link>
                    <Link href="/verify" className="underline underline-offset-4">
                        Verify a credential
                    </Link>
                </div>
            </div>
        </main>
    );
}
