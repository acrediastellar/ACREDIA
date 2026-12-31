import type { ReactNode } from 'react';
import { Check, ShieldCheck } from 'lucide-react';

const checks = ['Issued by an approved institution', 'Details match the public record', 'Not revoked, not expired'];

/**
 * What Acredia does, in one picture: a certificate is read, then confirmed.
 * Plays once in CSS (see "Certificate scene" in globals.css); the finished
 * picture is the default, so it is complete without motion too.
 *
 * The certificate is a labelled sample and names no real institution. Pass a
 * `qr` (QrMark, Server Components only) to print a working QR code on it.
 */
export function CertificateScene({ qr }: { qr?: ReactNode }) {
    return (
        <div className="certificate-scene relative mx-auto w-full max-w-[34rem] pb-31 sm:pb-20 lg:mr-0">
            <div className="certificate relative overflow-hidden rounded-md bg-[#fffdf7] p-3 text-[var(--navy-800)] shadow-xl">
                <div className="certificate-paper relative border border-[var(--gold-500)] px-5 py-7 text-center outline outline-1 outline-offset-[3px] outline-[var(--gold-400)]/50 sm:px-9 sm:py-9">
                    <p className="font-serif text-lg sm:text-xl">Example University</p>
                    <p className="mt-6 text-xs text-muted-foreground">This is to certify that</p>
                    <p className="mt-2 font-serif text-2xl italic sm:text-[1.9rem]">Sample Graduate</p>
                    <p className="mt-3 text-xs text-muted-foreground">has been awarded the degree of</p>
                    <p className="mt-2 font-serif text-lg font-semibold sm:text-xl">Bachelor of Science</p>
                    <p className="mt-3 text-xs text-muted-foreground">Sample certificate, 15 June 2026</p>
                    <div className="mt-5 flex h-16 justify-end sm:h-20">{qr}</div>
                </div>
                <div aria-hidden="true" className="certificate-beam" />
            </div>

            <div className="certificate-result absolute bottom-0 left-3 right-3 rounded-2xl bg-white p-4 text-foreground shadow-xl sm:left-auto sm:-right-2 sm:w-[19rem] sm:p-5 lg:-left-14 lg:right-auto">
                <p className="flex items-center gap-2.5 font-semibold">
                    <span className="certificate-seal flex h-8 w-8 items-center justify-center rounded-full bg-success text-white">
                        <ShieldCheck className="h-4.5 w-4.5" />
                    </span>
                    Credential verified
                </p>
                <ul className="mt-3 space-y-1.5 text-sm text-muted-foreground">
                    {checks.map((check) => (
                        <li key={check} className="certificate-check flex items-center gap-2">
                            <Check className="h-4 w-4 shrink-0 text-success" />
                            {check}
                        </li>
                    ))}
                </ul>
            </div>
        </div>
    );
}
