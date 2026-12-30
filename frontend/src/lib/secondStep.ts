import type { User } from '@supabase/supabase-js';

/**
 * Two-step login rules shared by the server guard and the console gate
 * (docs/decisions/0013-two-step-login.md).
 *
 * Supabase writes how a person signed in into the access token: `aal1` after a
 * password, `aal2` once they also entered the code from their authenticator.
 */
export type AssuranceLevel = 'aal1' | 'aal2';

/** Main and backup. Codes are tried against each, so the number stays small. */
export const MAX_AUTHENTICATORS = 2;

export const SECOND_STEP_REQUIRED = 'Two-step login is required. Sign in again and enter the code from your authenticator app.';

/**
 * Reads the level from a token without checking its signature. On the server,
 * call it only for a token the Auth server has just accepted.
 */
export function assuranceLevel(accessToken: string | null | undefined): AssuranceLevel {
    try {
        const payload = (accessToken ?? '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        const claims = JSON.parse(atob(payload)) as { aal?: unknown };
        return claims.aal === 'aal2' ? 'aal2' : 'aal1';
    } catch {
        return 'aal1';
    }
}

/** Roles that must use two-step login. Students may sign in with a password. */
export function isStaffRole(role: string | null | undefined): boolean {
    return role === 'admin' || role === 'institution';
}

/** Whether the account has an authenticator that was confirmed with a code. */
export function hasAuthenticator(user: Pick<User, 'factors'> | null | undefined): boolean {
    return Boolean(user?.factors?.some((factor) => factor.status === 'verified'));
}
