export const supabaseUrl = 'https://ssr-fixture.supabase.co';
export const sessionCookieName = 'sb-ssr-fixture-auth-token';
/** An authenticator confirmed with a code, as the Auth server returns it. */
export const verifiedFactors = [{ id: 'fixture-factor', factor_type: 'totp', status: 'verified' }];
export const sessionUser = {
    id: 'ssr-fixture-user',
    email: 'issuer@acredia.test',
    aud: 'authenticated',
    role: 'authenticated',
    app_metadata: {},
    user_metadata: {},
    factors: verifiedFactors,
    created_at: '2026-01-01T00:00:00Z',
};

/** `aal2` is a session that passed the second sign-in step; `aal1` only gave a password. */
export function authSession(expiresIn = 3600, aal: 'aal1' | 'aal2' = 'aal2') {
    const expires_at = Math.floor(Date.now() / 1000) + expiresIn;
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    return {
        access_token: `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: sessionUser.id, exp: expires_at, aal })}.c2ln`,
        refresh_token: 'fixture-refresh-token',
        token_type: 'bearer',
        expires_at,
        expires_in: expiresIn,
        user: sessionUser,
    };
}

export function sessionCookieValue(session: ReturnType<typeof authSession>) {
    return `base64-${Buffer.from(JSON.stringify(session)).toString('base64url')}`;
}

export const invalidRefreshError = { code: 'refresh_token_not_found', msg: 'Refresh Token Not Found' };
