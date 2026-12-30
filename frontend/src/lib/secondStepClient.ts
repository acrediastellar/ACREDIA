import { MAX_AUTHENTICATORS } from './secondStep';
import { supabase } from './supabase';

/** Browser calls for two-step login: setting up an authenticator and entering codes. */

export interface Authenticator {
    id: string;
    name: string;
    addedAt: string;
}

export interface AuthenticatorSetup {
    id: string;
    qrCode: string;
    /** For typing in by hand when the QR code cannot be scanned. */
    secret: string;
}

const WRONG_CODE = 'That code is not correct. Codes change every 30 seconds, so enter the newest one.';

/** Leaves only the digits: some apps show a space in the middle of the code. */
export function normalizeCode(value: string): string {
    return value.replace(/\D/g, '').slice(0, 6);
}

function friendlyMessage(error: { code?: string; message: string; status?: number }): string {
    if (error.code === 'mfa_verification_failed') return WRONG_CODE;
    if (error.status === 429 || error.code === 'over_request_rate_limit') {
        return 'Too many attempts. Wait a minute, then try again.';
    }
    return error.message || 'Something went wrong. Try again.';
}

export async function listAuthenticators(): Promise<Authenticator[]> {
    const { data, error } = await supabase.auth.mfa.listFactors();
    if (error) throw new Error(friendlyMessage(error));
    return data.totp.map((factor) => ({
        id: factor.id,
        name: factor.friendly_name || 'Authenticator',
        addedAt: factor.created_at,
    }));
}

/** Starts a setup. It counts only once {@link enterCode} confirms it. */
export async function startAuthenticatorSetup(): Promise<AuthenticatorSetup> {
    const { data: factors, error: listError } = await supabase.auth.mfa.listFactors();
    if (listError) throw new Error(friendlyMessage(listError));

    // Setups that were opened and never finished.
    for (const factor of factors.all.filter((item) => item.status === 'unverified')) {
        const { error } = await supabase.auth.mfa.unenroll({ factorId: factor.id });
        if (error) throw new Error(friendlyMessage(error));
    }

    const used = new Set(factors.totp.map((factor) => factor.friendly_name));
    const friendlyName =
        Array.from({ length: MAX_AUTHENTICATORS }, (_, index) => `Authenticator ${index + 1}`).find(
            (name) => !used.has(name),
        ) ?? `Authenticator ${MAX_AUTHENTICATORS + 1}`;

    const { data, error } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        issuer: 'Acredia',
        friendlyName,
    });
    if (error) throw new Error(friendlyMessage(error));

    // Loaded here because only a setup needs it, not every sign-in.
    const { default: QRCode } = await import('qrcode');
    return {
        id: data.id,
        qrCode: await QRCode.toDataURL(data.totp.uri, { width: 208, margin: 2 }),
        secret: data.totp.secret,
    };
}

/**
 * Checks a code against each authenticator, so people with a backup do not have
 * to say which one they are holding. Returns a message, or null on success.
 */
export async function enterCode(code: string, authenticatorIds: string[]): Promise<string | null> {
    let message = WRONG_CODE;
    for (const factorId of authenticatorIds) {
        const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
        if (!error) return null;
        message = friendlyMessage(error);
        if (error.code !== 'mfa_verification_failed') break;
    }
    return message;
}

export async function removeAuthenticator(id: string): Promise<void> {
    const { error } = await supabase.auth.mfa.unenroll({ factorId: id });
    if (error) throw new Error(friendlyMessage(error));
    // The current token still names the removed authenticator.
    await supabase.auth.refreshSession();
}
