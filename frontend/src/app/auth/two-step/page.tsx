'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AuthShell } from '@/components/auth/AuthShell';
import { AuthenticatorSetup, CodeForm, FormError, LostPhoneHelp } from '@/components/auth/SecondStep';
import { Button } from '@/components/ui/button';
import { getErrorMessage, sanitizeAuthRedirect } from '@/lib/authFlow';
import { resolveUserRoleClient } from '@/lib/roleResolver';
import { assuranceLevel, isStaffRole } from '@/lib/secondStep';
import { listAuthenticators } from '@/lib/secondStepClient';
import { safeGetSession, signOut, supabase } from '@/lib/supabase';
import type { User } from '@supabase/supabase-js';

type Step = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'setup' } | { kind: 'code'; ids: string[] };

/**
 * The second sign-in step for staff and administrators: set up an authenticator
 * the first time, enter its code after that. The consoles send people here;
 * the server refuses their requests until it is done.
 */
function TwoStepForm() {
    const router = useRouter();
    const next = sanitizeAuthRedirect(useSearchParams().get('next'));
    const [step, setStep] = useState<Step>({ kind: 'loading' });

    const finish = useCallback(() => router.replace(next), [next, router]);

    useEffect(() => {
        let mounted = true;
        const decide = async (): Promise<Step | null> => {
            const { data } = await safeGetSession();
            if (!data.session) {
                router.replace(`/auth/login?next=${encodeURIComponent(next)}`);
                return null;
            }
            if (assuranceLevel(data.session.access_token) === 'aal2') {
                finish();
                return null;
            }
            const authenticators = await listAuthenticators();
            if (authenticators.length > 0) {
                return { kind: 'code', ids: authenticators.map((item) => item.id) };
            }
            // Students do not need it, and could not manage it afterwards.
            if (!isStaffRole(await resolveUserRoleClient(supabase, data.session.user as User))) {
                finish();
                return null;
            }
            return { kind: 'setup' };
        };
        decide()
            .then((result) => {
                if (mounted && result) setStep(result);
            })
            .catch((error: unknown) => {
                if (mounted) {
                    setStep({ kind: 'error', message: getErrorMessage(error, 'Could not load your account.') });
                }
            });
        return () => {
            mounted = false;
        };
    }, [finish, next, router]);

    const leave = async () => {
        await signOut();
        router.replace('/auth/login');
    };

    const settingUp = step.kind === 'setup';

    return (
        <AuthShell
            title={settingUp ? 'Set up two-step login' : 'Enter your code'}
            subtitle={
                settingUp
                    ? 'Your account can reach other people’s records, so signing in takes your password and a code from your phone.'
                    : 'Open your authenticator app and enter the code it shows for Acredia.'
            }
            footer={
                <Button type="button" variant="ghost" className="w-full" onClick={leave}>
                    Sign in with another account
                </Button>
            }
        >
            {step.kind === 'loading' && (
                <p className="text-sm text-muted-foreground" role="status">
                    Loading…
                </p>
            )}
            {step.kind === 'error' && (
                <div className="space-y-4">
                    <FormError>{step.message}</FormError>
                    <Button type="button" className="w-full" onClick={() => window.location.reload()}>
                        Try again
                    </Button>
                </div>
            )}
            {step.kind === 'setup' && <AuthenticatorSetup onDone={finish} />}
            {step.kind === 'code' && (
                <div className="space-y-6">
                    <CodeForm authenticatorIds={step.ids} submitLabel="Continue" onDone={finish} />
                    <LostPhoneHelp />
                </div>
            )}
        </AuthShell>
    );
}

export default function TwoStepPage() {
    return (
        <Suspense
            fallback={
                <div className="flex min-h-dvh items-center justify-center bg-background">
                    <div className="text-muted-foreground">Loading…</div>
                </div>
            }
        >
            <TwoStepForm />
        </Suspense>
    );
}
