'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, RotateCcw, XCircle } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { fingerprintText, type SampleCredential } from '@/lib/sampleFingerprint';
import { cn } from '@/lib/utils';

const FIELDS: { key: keyof SampleCredential; label: string }[] = [
    { key: 'name', label: 'Name' },
    { key: 'award', label: 'Award' },
    { key: 'grade', label: 'Grade' },
];

async function sha256Hex(text: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function Fingerprint({ value, compareTo }: { value: string; compareTo?: string }) {
    return (
        <p className="mt-2 break-all font-mono text-[0.8rem] leading-6">
            {Array.from(value, (char, i) => (
                <span key={i} className={compareTo && compareTo[i] !== char ? 'text-[#ffb4a8]' : undefined}>
                    {char}
                </span>
            ))}
        </p>
    );
}

/**
 * Lets a visitor alter a sample credential and watch its real SHA-256
 * fingerprint stop matching. Runs in the browser and sends nothing.
 * `recorded` is computed on the server, so the section is complete before
 * any script runs.
 */
export function TamperDemo({ issued, recorded }: { issued: SampleCredential; recorded: string }) {
    const [values, setValues] = useState(issued);
    const [current, setCurrent] = useState(recorded);

    useEffect(() => {
        let latest = true;
        void sha256Hex(fingerprintText(values)).then((hash) => {
            if (latest) setCurrent(hash);
        });
        return () => {
            latest = false;
        };
    }, [values]);

    const matches = current === recorded;
    const edited = FIELDS.some(({ key }) => values[key] !== issued[key]);

    return (
        <div className="grid overflow-hidden rounded-3xl border border-border shadow-md lg:grid-cols-[1fr_1.25fr]">
            <div className="bg-card p-6 sm:p-9">
                <h3 className="text-lg font-semibold text-foreground">Sample credential</h3>
                <p className="mt-1 text-sm text-muted-foreground">Change any letter or number.</p>
                <div className="mt-6 space-y-4">
                    {FIELDS.map(({ key, label }) => (
                        <div key={key}>
                            <label htmlFor={`tamper-${key}`} className="text-sm font-medium text-foreground">
                                {label}
                            </label>
                            <Input
                                id={`tamper-${key}`}
                                value={values[key]}
                                maxLength={60}
                                autoComplete="off"
                                spellCheck={false}
                                onChange={(event) => setValues((previous) => ({ ...previous, [key]: event.target.value }))}
                                className="mt-1.5"
                            />
                        </div>
                    ))}
                </div>
                <button
                    type="button"
                    onClick={() => setValues(issued)}
                    disabled={!edited}
                    className="mt-5 inline-flex min-h-8 items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline disabled:invisible"
                >
                    <RotateCcw className="h-4 w-4" />
                    Undo my changes
                </button>
            </div>

            <div className="flex flex-col bg-[var(--navy-800)] p-6 text-white sm:p-9">
                <p className="text-sm font-medium text-white/75">Fingerprint recorded when it was issued</p>
                <Fingerprint value={recorded} />
                <p className="mt-6 text-sm font-medium text-white/75">Fingerprint of what is written now</p>
                <Fingerprint value={current} compareTo={recorded} />
                <div
                    role="status"
                    className={cn(
                        'mt-8 flex items-start gap-3 rounded-xl p-4 transition-colors duration-300 lg:mt-auto',
                        matches ? 'bg-success' : 'bg-destructive',
                    )}
                >
                    {matches ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" /> : <XCircle className="mt-0.5 h-5 w-5 shrink-0" />}
                    <p className="text-sm leading-6">
                        <span className="block font-semibold">{matches ? 'They match' : 'They do not match'}</span>
                        {matches
                            ? 'Nothing has been changed since the credential was issued.'
                            : 'Something was changed after the credential was issued.'}
                    </p>
                </div>
            </div>
        </div>
    );
}
