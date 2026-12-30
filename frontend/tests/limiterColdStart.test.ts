// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/serverAuth', async (original) => ({
    ...(await original<typeof import('@/lib/serverAuth')>()),
    getServiceRoleClient: () => ({
        from: () => ({ insert: async () => ({ error: null }) }),
    }),
}));

// A malformed token ends the request right after the limiter, before any lookup.
const calls = {
    'verify by token ID': async () => {
        const { GET } = await import('@/app/api/verify/[token]/route');
        return GET(new NextRequest('https://acredia.test/api/verify/x'), {
            params: Promise.resolve({ token: 'x' }),
        });
    },
    'share link': async () => {
        const { GET } = await import('@/app/api/credentials/share/[shareToken]/route');
        return GET(new NextRequest('https://acredia.test/api/credentials/share/x'), {
            params: Promise.resolve({ shareToken: 'x' }),
        });
    },
};

describe.each(Object.entries(calls))('the first request to a new server: %s', (_name, call) => {
    beforeEach(() => {
        // A new copy of the limiter, as on a server that has just started.
        vi.resetModules();
        vi.stubEnv('NODE_ENV', 'production');
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => Response.json([{ result: 1 }, { result: 1 }, { result: 60 }])),
        );
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
    });

    it('is answered when the shared limiter is set up', async () => {
        vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://redis.test');
        vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'test');
        expect((await call()).status).toBeLessThan(500);
    });

    it('is refused when the shared limiter is not set up', async () => {
        vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
        vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '');
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        expect((await call()).status).toBe(500);
    });
});
