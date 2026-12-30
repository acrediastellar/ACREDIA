import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * src/lib/issuerRegistry.ts: the public issuer registry, shared by
 * GET /api/issuers and the server-rendered /issuers page (review §4.5).
 */

const config = vi.hoisted(() => ({ supabase: { url: 'https://test.supabase.co', anonKey: 'test-anon-key' } }));
const captureException = vi.hoisted(() => vi.fn());

vi.mock('../src/lib/runtimeConfig', () => ({ runtimeConfig: config }));
vi.mock('../src/lib/debug', () => ({ captureException }));
const redis = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock('../src/lib/redis', () => ({ getRedis: () => redis }));
vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn() }));

const { createClient } = await import('@supabase/supabase-js');
const { fetchVerifiedIssuers, loadVerifiedIssuersForPage, ISSUER_REGISTRY_MAX_AGE_SECONDS } = await import(
    '../src/lib/issuerRegistry'
);

const ROW = {
    id: 'inst-1',
    name: 'Acredia Academy',
    wallet_address: 'GAcrediaIssuerWallet0000000000000000000000000000001',
    authorization_tx_hash: 'a'.repeat(64),
    created_at: '2026-10-01T00:00:00.000Z',
};

/** A Supabase client stand-in that records the query it was given. */
function client(result: { data: unknown; error: unknown }) {
    const calls: Record<string, unknown[]> = {};
    const builder = {
        select: (...args: unknown[]) => ((calls.select = args), builder),
        eq: (...args: unknown[]) => ((calls.eq = args), builder),
        order: async (...args: unknown[]) => ((calls.order = args), result),
    };
    return { calls, client: { from: (...args: unknown[]) => ((calls.from = args), builder) } };
}

beforeEach(() => {
    vi.mocked(createClient).mockReset();
    captureException.mockReset();
    redis.get.mockReset().mockResolvedValue(null);
    redis.set.mockReset().mockResolvedValue('OK');
    config.supabase = { url: 'https://test.supabase.co', anonKey: 'test-anon-key' };
});

describe('fetchVerifiedIssuers', () => {
    it('reads verified institutions, newest first, without personal columns', async () => {
        const { calls, client: db } = client({ data: [ROW], error: null });
        const issuers = await fetchVerifiedIssuers(db as never);

        expect(calls.from).toEqual(['institutions']);
        expect(calls.eq).toEqual(['verified', true]);
        expect(calls.order).toEqual(['created_at', { ascending: false }]);
        expect(String(calls.select?.[0])).not.toMatch(/email/);
        expect(issuers).toEqual([
            {
                id: 'inst-1',
                name: 'Acredia Academy',
                wallet_address: ROW.wallet_address,
                authorization_tx_hash: ROW.authorization_tx_hash,
                verified_at: ROW.created_at,
            },
        ]);
    });

    it('throws a database error', async () => {
        const { client: db } = client({ data: null, error: new Error('db down') });
        await expect(fetchVerifiedIssuers(db as never)).rejects.toThrow('db down');
    });
});

describe('loadVerifiedIssuersForPage', () => {
    it('returns the registry for the page to render', async () => {
        vi.mocked(createClient).mockReturnValue(client({ data: [ROW], error: null }).client as never);
        expect(await loadVerifiedIssuersForPage()).toHaveLength(1);
    });

    it('bounds the database read, and keeps it out of Next.js\'s own cache', async () => {
        vi.mocked(createClient).mockReturnValue(client({ data: [], error: null }).client as never);
        await loadVerifiedIssuersForPage();

        const options = vi.mocked(createClient).mock.calls[0][2] as { global: { fetch: typeof fetch } };
        const realFetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('[]'));
        vi.stubGlobal('fetch', realFetch);
        try {
            await options.global.fetch('https://test.supabase.co/rest/v1/institutions', { method: 'GET' });
        } finally {
            vi.unstubAllGlobals();
        }

        // Next serves an expired entry once more, however old it is, so a
        // suspended institution could be shown as verified days later.
        const init = realFetch.mock.calls[0][1] as RequestInit & { next?: unknown };
        expect(init.next).toBeUndefined();
        expect(init.cache).toBe('no-store');
        expect(init.signal).toBeInstanceOf(AbortSignal);
        expect(init.method).toBe('GET');
    });

    it('saves the list with an expiry, so a suspended institution is gone within a minute', async () => {
        vi.mocked(createClient).mockReturnValue(client({ data: [ROW], error: null }).client as never);
        const issuers = await loadVerifiedIssuersForPage();

        expect(ISSUER_REGISTRY_MAX_AGE_SECONDS).toBe(60);
        expect(redis.set).toHaveBeenCalledWith(expect.stringContaining('https://test.supabase.co'), JSON.stringify(issuers), {
            ex: 60,
        });
    });

    it('reuses a saved list without asking the database', async () => {
        const { calls, client: db } = client({ data: [], error: null });
        vi.mocked(createClient).mockReturnValue(db as never);
        redis.get.mockResolvedValue(JSON.stringify([{ id: 'inst-1' }]));

        expect(await loadVerifiedIssuersForPage()).toEqual([{ id: 'inst-1' }]);
        expect(calls.from).toBeUndefined();
    });

    it('asks the database when Redis is down', async () => {
        vi.mocked(createClient).mockReturnValue(client({ data: [ROW], error: null }).client as never);
        redis.get.mockRejectedValue(new Error('redis down'));
        redis.set.mockRejectedValue(new Error('redis down'));

        expect(await loadVerifiedIssuersForPage()).toHaveLength(1);
    });

    it('returns null, and reports it, when the database fails, so the page loads the list in the browser', async () => {
        vi.mocked(createClient).mockReturnValue(client({ data: null, error: new Error('db down') }).client as never);

        expect(await loadVerifiedIssuersForPage()).toBeNull();
        expect(captureException).toHaveBeenCalledOnce();
    });

    it('returns null without Supabase configuration', async () => {
        config.supabase = { url: '', anonKey: '' };

        expect(await loadVerifiedIssuersForPage()).toBeNull();
        expect(createClient).not.toHaveBeenCalled();
    });
});
