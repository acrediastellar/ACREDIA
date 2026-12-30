'use client';

import { useState } from 'react';
import Image from 'next/image';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CONTACT_EMAIL, CONTACT_MAILTO } from '@/lib/contact';
import { getErrorMessage } from '@/lib/authFlow';
import {
    enterCode,
    normalizeCode,
    startAuthenticatorSetup,
    type AuthenticatorSetup as Setup,
} from '@/lib/secondStepClient';

export function FormError({ children }: { children: string }) {
    if (!children) return null;
    return (
        <div
            className="rounded-lg border border-destructive/25 bg-destructive/8 px-4 py-3 text-sm text-destructive"
            role="alert"
        >
            {children}
        </div>
    );
}

/** Asks for the 6-digit code from any of the given authenticators. */
export function CodeForm({
    authenticatorIds,
    submitLabel,
    onDone,
}: {
    authenticatorIds: string[];
    submitLabel: string;
    onDone: () => void | Promise<void>;
}) {
    const [code, setCode] = useState('');
    const [error, setError] = useState('');
    const [checking, setChecking] = useState(false);

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault();
        setError('');
        setChecking(true);
        try {
            const problem = await enterCode(code, authenticatorIds);
            if (problem) {
                setError(problem);
                setCode('');
                return;
            }
            await onDone();
        } catch (err) {
            setError(getErrorMessage(err, 'Something went wrong. Try again.'));
        } finally {
            setChecking(false);
        }
    };

    return (
        <form onSubmit={handleSubmit} className="space-y-5">
            <div className="space-y-2">
                <Label htmlFor="authenticator-code">6-digit code</Label>
                <Input
                    id="authenticator-code"
                    value={code}
                    onChange={(event) => setCode(normalizeCode(event.target.value))}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder="123456"
                    required
                    aria-invalid={Boolean(error)}
                    className="font-mono text-lg tracking-[0.3em]"
                />
            </div>
            <FormError>{error}</FormError>
            <Button type="submit" size="lg" className="w-full" disabled={checking || code.length !== 6}>
                {checking ? 'Checking…' : submitLabel}
            </Button>
        </form>
    );
}

/** What to do without the phone. Shown wherever a code is asked for. */
export function LostPhoneHelp() {
    return (
        <p className="text-sm leading-6 text-muted-foreground">
            Lost your phone? Use your backup authenticator if you added one. If not, ask an owner of your
            institution to reset your two-step login from the Team page, or email{' '}
            <a href={CONTACT_MAILTO} className="font-medium text-primary hover:underline">
                {CONTACT_EMAIL}
            </a>
            .
        </p>
    );
}

/** Adds an authenticator: scan, then confirm with a first code. */
export function AuthenticatorSetup({
    submitLabel = 'Turn on two-step login',
    onDone,
}: {
    submitLabel?: string;
    onDone: () => void | Promise<void>;
}) {
    const [setup, setSetup] = useState<Setup | null>(null);
    const [error, setError] = useState('');
    const [starting, setStarting] = useState(false);

    const start = async () => {
        setError('');
        setStarting(true);
        try {
            setSetup(await startAuthenticatorSetup());
        } catch (err) {
            setError(getErrorMessage(err, 'Could not start the setup. Try again.'));
        } finally {
            setStarting(false);
        }
    };

    if (!setup) {
        return (
            <div className="space-y-5">
                <p className="text-sm leading-6 text-muted-foreground">
                    You need an authenticator app on your phone, such as Google Authenticator, Microsoft
                    Authenticator or 1Password. Install one first if you do not have it.
                </p>
                <FormError>{error}</FormError>
                <Button type="button" size="lg" className="w-full" onClick={start} disabled={starting}>
                    {starting ? 'Preparing…' : 'Show the QR code'}
                </Button>
            </div>
        );
    }

    return (
        <div className="space-y-5">
            <div>
                <p className="text-sm font-medium text-foreground">1. Scan this with your authenticator app</p>
                <Image
                    src={setup.qrCode}
                    alt="QR code for your authenticator app"
                    width={208}
                    height={208}
                    unoptimized
                    className="mt-3 rounded-lg border border-border bg-white"
                />
                <p className="mt-3 text-sm text-muted-foreground">Cannot scan it? Type this key into the app:</p>
                <p className="mt-1 break-all rounded-lg bg-secondary px-3 py-2 font-mono text-sm text-foreground">
                    {setup.secret}
                </p>
            </div>
            <div>
                <p className="mb-3 text-sm font-medium text-foreground">2. Enter the code the app shows</p>
                <CodeForm authenticatorIds={[setup.id]} submitLabel={submitLabel} onDone={onDone} />
            </div>
        </div>
    );
}
