'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AuthShell } from '@/components/auth/AuthShell';
import { CodeForm, LostPhoneHelp } from '@/components/auth/SecondStep';
import { cn } from '@/lib/utils';
import { listAuthenticators } from '@/lib/secondStepClient';
import {
    getErrorMessage,
    getPasswordRequirements,
    getPasswordValidationError,
    sanitizeAuthRedirect,
} from '@/lib/authFlow';
import { acceptInviteCode, safeGetSession, supabase, updatePassword } from '@/lib/supabase';
import { api, ApiAuthError, ApiError } from '@/lib/client/apiClient';
import { captureException } from '@/lib/debug';

/**
 * Invite acceptance for a student an institution invites, and for an
 * institution member — the POC the admin console
 * provisions, or a colleague an owner invites from the Team page (Issue #307).
 *
 * The account is provisioned with no password and a single-use invite link is
 * emailed. This page is where its owner chooses their own password. Neither Acredia staff nor the inviting
 * owner ever see it.
 */
function AcceptInviteForm() {
    const router = useRouter();
    const searchParams = useSearchParams();
    const nextRedirect = sanitizeAuthRedirect(searchParams.get('next'));
    // Our invite email carries the one-time code itself. It is spent when the
    // form is submitted, not when the page opens: mail scanners open every link
    // in a message and would otherwise use it up before the person does.
    const [inviteCode, setInviteCode] = useState(
        searchParams.get('type') === 'invite' ? searchParams.get('token_hash') : null,
    );

    const [password, setPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [checkingSession, setCheckingSession] = useState(!inviteCode);
    const [hasInviteSession, setHasInviteSession] = useState(Boolean(inviteCode));
    // A member invited back still has their authenticator, and Supabase wants
    // its code before it changes the password.
    const [codeNeededFrom, setCodeNeededFrom] = useState<string[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [accepted, setAccepted] = useState(false);
    // What the membership activation returned, so the confirmation can say
    // what happened instead of assuming success (Issue #307).
    const [acceptance, setAcceptance] = useState<
        | {
              ok: true;
              role: string | null;
              institutionName: string | null;
              canIssue: boolean;
          }
        | { ok: false; message: string }
        | null
    >(null);

    const passwordRequirements = getPasswordRequirements(password);

    useEffect(() => {
        if (inviteCode) return;
        let mounted = true;
        let sessionTimeout: ReturnType<typeof setTimeout> | undefined;

        const finishChecking = (ready: boolean) => {
            if (!mounted) {
                return;
            }

            setHasInviteSession(ready);
            setCheckingSession(false);
        };

        const {
            data: { subscription },
        } = supabase.auth.onAuthStateChange((event, session) => {
            if (event === 'PASSWORD_RECOVERY' || event === 'SIGNED_IN' || session?.user) {
                finishChecking(true);
            }
        });

        safeGetSession()
            .then(({ data: { session } }) => {
                if (session?.user) {
                    finishChecking(true);
                    return;
                }

                sessionTimeout = setTimeout(() => finishChecking(false), 1500);
            })
            .catch(() => {
                sessionTimeout = setTimeout(() => finishChecking(false), 1500);
            });

        return () => {
            mounted = false;
            subscription.unsubscribe();
            if (sessionTimeout) {
                clearTimeout(sessionTimeout);
            }
        };
    }, [inviteCode]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        await activate();
    };

    const activate = async () => {
        setError('');

        const passwordError = getPasswordValidationError(password);
        if (passwordError) {
            setError(passwordError);
            return;
        }

        if (password !== confirmPassword) {
            setError('Passwords do not match.');
            return;
        }

        setLoading(true);

        try {
            if (inviteCode) {
                const { error: codeError } = await acceptInviteCode(inviteCode);
                if (codeError) {
                    setHasInviteSession(false);
                    setInviteCode(null);
                    return;
                }
                setInviteCode(null);
            }

            const { error: updateError } = await updatePassword(password);

            if (updateError?.code === 'insufficient_aal') {
                setCodeNeededFrom((await listAuthenticators()).map((item) => item.id));
                return;
            }

            // Retrying a half-finished invitation with the same password is fine.
            if (updateError && updateError.code !== 'same_password') {
                setError(updateError.message);
                return;
            }

            setPassword('');
            setConfirmPassword('');
            setAccepted(true);

            // Activate the membership. The password is already set either way;
            // what this decides is whether the account can act for the
            // institution, so its outcome is shown rather than assumed.
            try {
                const payload = await api.post<{
                    success: true;
                    role?: string | null;
                    institution?: { name?: string | null; verified?: boolean } | null;
                }>('/api/auth/accept-invite');
                setAcceptance({
                    ok: true,
                    role: payload.role ?? null,
                    institutionName: payload.institution?.name ?? null,
                    canIssue: payload.institution?.verified === true,
                });
            } catch (markError) {
                if (markError instanceof ApiAuthError && !markError.payload) {
                    return;
                }
                if (markError instanceof ApiError) {
                    setAcceptance({
                        ok: false,
                        message:
                            markError.message ||
                            'Your password is set, but your invitation could not be completed. Sign in and contact whoever invited you.',
                    });
                } else {
                    captureException(markError, { context: 'acceptInviteMark' });
                }
            }
        } catch (err: unknown) {
            setError(getErrorMessage(err, 'Unable to set your password'));
        } finally {
            setLoading(false);
        }
    };

    return (
        <AuthShell
            title="Set up your Acredia account"
            subtitle="Choose a password to finish setting up your account."
            footer={
                <p className="text-center text-sm text-muted-foreground">
                    <Link
                        href={`/auth/login?next=${encodeURIComponent(nextRedirect)}`}
                        className="font-semibold text-primary hover:underline"
                    >
                        Back to sign in
                    </Link>
                </p>
            }
        >
            {checkingSession && (
                <div
                    className="rounded-lg border border-info/25 bg-info/8 px-4 py-3 text-sm text-info"
                    role="status"
                >
                    Checking your invite link…
                </div>
            )}

            {!checkingSession && !hasInviteSession && (
                <div
                    className="rounded-lg border border-destructive/25 bg-destructive/8 px-4 py-3 text-sm text-destructive"
                    role="alert"
                >
                    This invite link is invalid, has already been used, or has expired. Ask
                    whoever invited you to send a new one. If you already chose a password, sign in.
                </div>
            )}

            {!accepted && codeNeededFrom.length > 0 && (
                <div className="space-y-6">
                    <p className="text-sm text-muted-foreground">
                        You already use two-step login. Enter the code from your authenticator app to save your
                        new password.
                    </p>
                    <CodeForm
                        authenticatorIds={codeNeededFrom}
                        submitLabel="Continue"
                        onDone={async () => {
                            setCodeNeededFrom([]);
                            await activate();
                        }}
                    />
                    <LostPhoneHelp />
                </div>
            )}

            {!checkingSession && hasInviteSession && !accepted && codeNeededFrom.length === 0 && (
                <form onSubmit={handleSubmit} className="space-y-5">
                    <div className="space-y-2">
                        <Label htmlFor="password">Choose a password</Label>
                        <Input
                            id="password"
                            type="password"
                            placeholder="••••••••"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            required
                            autoComplete="new-password"
                            aria-describedby="password-requirements"
                        />
                        <ul id="password-requirements" className="mt-2 grid gap-1.5 text-sm">
                            {passwordRequirements.map((requirement) => (
                                <li
                                    key={requirement.id}
                                    className={cn(
                                        'flex items-center gap-2',
                                        requirement.isMet ? 'text-success' : 'text-muted-foreground',
                                    )}
                                >
                                    <CheckCircle2
                                        className={cn(
                                            'h-4 w-4',
                                            requirement.isMet
                                                ? 'text-success'
                                                : 'text-muted-foreground/40',
                                        )}
                                        aria-hidden="true"
                                    />
                                    <span>{requirement.label}</span>
                                </li>
                            ))}
                        </ul>
                    </div>

                    <div className="space-y-2">
                        <Label htmlFor="confirm-password">Confirm password</Label>
                        <Input
                            id="confirm-password"
                            type="password"
                            placeholder="••••••••"
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            required
                            autoComplete="new-password"
                            aria-invalid={Boolean(confirmPassword) && password !== confirmPassword}
                        />
                    </div>

                    {error && (
                        <div
                            className="rounded-lg border border-destructive/25 bg-destructive/8 px-4 py-3 text-sm text-destructive"
                            role="alert"
                        >
                            {error}
                        </div>
                    )}

                    <Button type="submit" size="lg" disabled={loading} className="w-full">
                        {loading ? 'Activating account…' : 'Activate account'}
                    </Button>
                </form>
            )}

            {accepted && acceptance?.ok === false && (
                <div className="space-y-4">
                    <div
                        className="rounded-lg border border-destructive/25 bg-destructive/8 px-4 py-3 text-sm text-destructive"
                        role="alert"
                    >
                        {acceptance.message}
                    </div>
                    <Button
                        type="button"
                        size="lg"
                        variant="outline"
                        onClick={() => router.push('/auth/login')}
                        className="w-full"
                    >
                        Go to sign in
                    </Button>
                </div>
            )}

            {accepted && loading && (
                <p className="text-sm text-muted-foreground" role="status">
                    Finishing your account…
                </p>
            )}

            {accepted && !loading && acceptance?.ok !== false && (
                <div className="space-y-4">
                    <div
                        className="rounded-lg border border-success/25 bg-success/8 px-4 py-3 text-sm text-success"
                        role="status"
                    >
                        {!acceptance
                            ? 'Your password is set.'
                            : acceptance.role === 'student'
                              ? `Your account is ready. Credentials${acceptance.institutionName ? ` from ${acceptance.institutionName}` : ''} appear in your dashboard as they are issued.`
                              : `Your account is active${acceptance.institutionName ? ` for ${acceptance.institutionName}` : ''}.${acceptance.canIssue ? '' : ' Before you can issue credentials, Acredia must also authorize your institution’s wallet.'}`}
                    </div>
                    {acceptance?.role === 'owner' && (
                        // The moment to fix the single point of contact is
                        // before it matters (Issue #307).
                        <div className="rounded-lg border border-border bg-secondary/40 px-4 py-3 text-sm">
                            <p className="font-semibold text-foreground">
                                Recommended next step: add a second member
                            </p>
                            <p className="mt-1 text-muted-foreground">
                                If you are the only person who can issue and you are locked out or
                                leave, your institution stops issuing until Acredia steps in.
                            </p>
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="mt-3"
                                onClick={() => router.push('/dashboard/team')}
                            >
                                Invite a colleague
                            </Button>
                        </div>
                    )}
                    <Button
                        type="button"
                        size="lg"
                        onClick={() => router.push(nextRedirect)}
                        className="w-full"
                    >
                        Continue to your dashboard
                    </Button>
                </div>
            )}
        </AuthShell>
    );
}

export default function AcceptInvitePage() {
    return (
        <Suspense
            fallback={
                <div className="flex min-h-dvh items-center justify-center bg-background">
                    <div className="text-muted-foreground">Loading…</div>
                </div>
            }
        >
            <AcceptInviteForm />
        </Suspense>
    );
}
