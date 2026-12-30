import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cookieRequest } from './fixtures/cookieRequest';
import { authSession, sessionCookieValue } from './fixtures/supabaseSession';

/**
 * Staff and administrators need the second sign-in step on every API route.
 * A password alone gives an `aal1` session, which the shared guard refuses.
 */

const state: {
    aal: 'aal1' | 'aal2';
    profileRole: string | null;
    member: boolean;
    factors: Array<{ status: string }>;
    lookupFails: boolean;
    lookups: number;
} = { aal: 'aal1', profileRole: null, member: false, factors: [], lookupFails: false, lookups: 0 };

const session = () => authSession(3600, state.aal);

vi.mock('@supabase/supabase-js', () => ({
    createClient: vi.fn(() => ({
        auth: {
            onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
            getSession: vi.fn(async () => ({ data: { session: session() }, error: null })),
            getUser: vi.fn(async () => ({
                data: { user: { id: 'user-1', email: 'person@acredia.test', factors: state.factors } },
                error: null,
            })),
        },
        from: vi.fn((table: string) => {
            state.lookups += 1;
            const answer = async () => {
                if (state.lookupFails) return { data: null, error: { message: 'database is down' } };
                if (table === 'profiles') {
                    return { data: state.profileRole ? { role: state.profileRole } : null, error: null };
                }
                return {
                    data: state.member ? { institution_id: 'inst-1', role: 'viewer', status: 'active' } : null,
                    error: null,
                };
            };
            const builder: Record<string, unknown> = {};
            for (const method of ['select', 'eq', 'order', 'limit']) builder[method] = () => builder;
            builder.maybeSingle = answer;
            return builder;
        }),
    })),
}));
vi.mock('next/headers', () => ({
    cookies: async () => {
        const { NextResponse } = await import('next/server');
        const store = new NextResponse().cookies;
        store.set('sb-example-auth-token', sessionCookieValue(session()));
        return store;
    },
}));
vi.mock('@supabase/ssr', async () => ({
    createServerClient: async (url: string, key: string) =>
        (await import('@supabase/supabase-js')).createClient(url, key),
}));

async function guard(options?: { allowPasswordOnly?: boolean }) {
    vi.resetModules();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';
    const { requireAuthenticatedRequest } = await import('../src/lib/serverAuth');
    return requireAuthenticatedRequest(cookieRequest('GET'), options);
}

beforeEach(() => {
    Object.assign(state, {
        aal: 'aal1', profileRole: null, member: false, factors: [], lookupFails: false, lookups: 0,
    });
});

describe('requireAuthenticatedRequest: second step', () => {
    it.each(['admin', 'institution'])('refuses %s accounts that only gave a password', async (role) => {
        state.profileRole = role;
        expect(await guard()).toMatchObject({ ok: false, status: 403, error: expect.stringMatching(/two-step/i) });
    });

    it('refuses an institution member whatever their profile says', async () => {
        state.profileRole = 'student';
        state.member = true;
        expect(await guard()).toMatchObject({ ok: false, status: 403 });
    });

    it.each(['admin', 'institution'])('accepts %s accounts that passed the second step', async (role) => {
        state.profileRole = role;
        state.aal = 'aal2';
        state.factors = [{ status: 'verified' }];
        expect(await guard()).toMatchObject({ ok: true, userId: 'user-1' });
        // Already proven, so it costs no database call.
        expect(state.lookups).toBe(0);
    });

    it('ends access at once when the authenticator is reset', async () => {
        state.profileRole = 'institution';
        state.aal = 'aal2';
        state.factors = [];
        expect(await guard()).toMatchObject({ ok: false, status: 403 });
    });

    it('does not ask students for it', async () => {
        state.profileRole = 'student';
        expect(await guard()).toMatchObject({ ok: true });
    });

    it('asks anyone who set up an authenticator', async () => {
        state.profileRole = 'student';
        state.factors = [{ status: 'verified' }];
        expect(await guard()).toMatchObject({ ok: false, status: 403 });
    });

    it('ignores an authenticator that was never confirmed', async () => {
        state.profileRole = 'student';
        state.factors = [{ status: 'unverified' }];
        expect(await guard()).toMatchObject({ ok: true });
    });

    it('refuses when it cannot find out who the account belongs to', async () => {
        state.lookupFails = true;
        expect(await guard()).toMatchObject({ ok: false, status: 500 });
    });

    it('lets an invited member accept before they set it up', async () => {
        state.profileRole = 'institution';
        expect(await guard({ allowPasswordOnly: true })).toMatchObject({ ok: true });
    });
});
