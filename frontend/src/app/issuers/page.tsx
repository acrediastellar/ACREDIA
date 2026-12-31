import { PageHero } from '@/components/marketing/PageHero';
import { PageTransition } from '@/components/marketing/PageTransition';
import { SiteLink } from '@/components/marketing/SiteLink';
import { SiteNavbar } from '@/components/marketing/SiteNavbar';
import { SiteFooter } from '@/components/marketing/SiteFooter';
import { loadVerifiedIssuersForPage } from '@/lib/issuerRegistry';
import { IssuerRegistry } from './IssuerRegistry';

export default async function IssuersPage() {
    // Rendered into the HTML so search engines and link previews see the
    // registry (review §4.5); the client only filters it.
    const issuers = await loadVerifiedIssuersForPage();

    return (
        <PageTransition>
        <div className="flex min-h-dvh flex-col">
            <SiteNavbar />

            <main id="main" className="flex-1">
                <PageHero
                    title="Verified Issuer Registry"
                    description="Acredia has checked every institution listed here, and each one is authorized on the Stellar blockchain. Use it to confirm that a credential comes from the institution it names."
                />

                {/* Search + list */}
                <section className="container-shell py-12 sm:py-16">
                    <IssuerRegistry initialIssuers={issuers} />

                    {/* How to verify note */}
                    <div className="mt-16 max-w-3xl border-t border-border pt-10 text-muted-foreground">
                        <h2 className="text-xl font-semibold text-foreground">How to check an issuer yourself</h2>
                        <ol className="mt-4 list-decimal space-y-2 pl-5 leading-7">
                            <li>Open the wallet address to see the institution’s account on Stellar Expert, a public blockchain explorer.</li>
                            <li>Open the on-chain authorization to see the transaction that gave it the right to issue.</li>
                            <li>Compare the wallet address here with the issuer wallet shown when you verify a credential.</li>
                        </ol>
                        <p className="mt-5">
                            To verify a specific credential, visit the{' '}
                            <SiteLink href="/verify" className="text-primary underline">
                                verification page
                            </SiteLink>
                            .
                        </p>
                    </div>
                </section>
            </main>

            <SiteFooter />
        </div>
        </PageTransition>
    );
}
