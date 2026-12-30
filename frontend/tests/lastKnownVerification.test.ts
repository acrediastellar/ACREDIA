/**
 * Issue #313 — the last known verification answer, kept in Upstash Redis for
 * outages (src/lib/verificationCache.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    getCachedIssuerAuthorization,
    getCachedRevocationStatus,
    getLastKnownVerification,
    LAST_KNOWN_TTL_SECONDS,
    REVOCATION_TTL_SECONDS,
    setCachedIssuerAuthorization,
    setCachedRevocationStatus,
    setLastKnownVerification,
    type LastKnownVerification,
} from '../src/lib/verificationCache';
import { runtimeConfig } from '../src/lib/runtimeConfig';

const REDIS = 'https://redis.test';
const key = (kind: string, id: string) => `verify:${runtimeConfig.contracts.CREDENTIAL_NFT}:${kind}:${id}`;

function record(overrides: Partial<LastKnownVerification> = {}): LastKnownVerification {
    return {
        onChain: {
            tokenId: '7',
            student: 'GSTUDENT',
            issuer: 'GISSUER',
            hash: 'ab'.repeat(32),
            issuedAt: 1_780_000_000,
            expiresAt: null,
            revoked: false,
        },
        revoked: false,
        issuerAuthorized: true,
        checkedAt: 1_900_000_000_000,
        ...overrides,
    };
}

type Command = [name: string, key: string, value?: string, option?: string, ttl?: number];

/**
 * An in-memory Upstash REST API, following its documented protocol: one
 * command as a JSON array POSTed to the root URL, or several to /pipeline.
 * Anything else is refused, so a wrongly shaped request cannot pass here and
 * fail against the real service.
 */
function stubRedis(initial: Record<string, string> = {}) {
    const store = new Map(Object.entries(initial));
    const ttls = new Map<string, number>();
    const run = ([name, key, value, option, ttl]: Command) => {
        const command = name.toUpperCase();
        if (command === 'GET') return { result: store.get(key) ?? null };
        if (command === 'SET' && value !== undefined && option?.toUpperCase() === 'EX' && ttl) {
            store.set(key, value);
            ttls.set(key, ttl);
            return { result: 'OK' };
        }
        return { error: 'ERR unknown command' };
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const { pathname } = new URL(String(input));
        if (init?.method === 'POST' && pathname === '/pipeline') {
            return Response.json((JSON.parse(String(init.body)) as Command[]).map(run));
        }
        if (init?.method === 'POST' && pathname === '/') {
            return Response.json(run(JSON.parse(String(init.body)) as Command));
        }
        return Response.json({ error: 'ERR unexpected request' }, { status: 400 });
    });
    vi.stubGlobal('fetch', fetchMock);
    return { store, ttls, fetchMock };
}

beforeEach(() => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', REDIS);
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'token');
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

describe('last known verification', () => {
    it('round-trips a record, kept for the documented window', async () => {
        const { ttls } = stubRedis();
        await setLastKnownVerification('7', record());

        await expect(getLastKnownVerification('7')).resolves.toEqual(record());
        expect(ttls.get(key('last-known', '7'))).toBe(LAST_KNOWN_TTL_SECONDS);
    });

    it('is null when nothing was recorded', async () => {
        stubRedis();
        await expect(getLastKnownVerification('7')).resolves.toBeNull();
    });

    it('stays revoked once seen revoked, even if an older "not revoked" write lands last', async () => {
        const { store } = stubRedis();
        // Two requests race: the revoked read is written first, the older
        // unrevoked one second.
        await setLastKnownVerification('7', record({ revoked: true, checkedAt: 2 }));
        await setLastKnownVerification('7', record({ revoked: false, checkedAt: 1 }));

        expect(JSON.parse(store.get(key('last-known', '7')) as string).revoked).toBe(false);
        await expect(getLastKnownVerification('7')).resolves.toMatchObject({ revoked: true });
    });

    it('never sets the revoked-seen flag for an unrevoked credential', async () => {
        const { store } = stubRedis();
        await setLastKnownVerification('7', record());
        expect(store.has(key('revoked-seen', '7'))).toBe(false);
    });

    it.each([
        ['unparseable JSON', '{nope'],
        ['a missing checkedAt', JSON.stringify({ ...record(), checkedAt: undefined })],
        ['a non-numeric checkedAt', JSON.stringify({ ...record(), checkedAt: '2030-01-01' })],
        ['a missing revocation flag', JSON.stringify({ ...record(), revoked: undefined })],
        ['a missing on-chain hash', JSON.stringify({ ...record(), onChain: { ...record().onChain, hash: '' } })],
        ['no on-chain record', JSON.stringify({ ...record(), onChain: null })],
    ])('ignores a record with %s rather than serve it', async (_name, raw) => {
        stubRedis({ [key('last-known', '7')]: raw });
        await expect(getLastKnownVerification('7')).resolves.toBeNull();
    });

    it('is null, not an error, when Redis is unreachable', async () => {
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
        await expect(getLastKnownVerification('7')).resolves.toBeNull();
        await expect(setLastKnownVerification('7', record())).resolves.toBeUndefined();
    });

    it('is null when Redis is not configured', async () => {
        vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);
        await expect(getLastKnownVerification('7')).resolves.toBeNull();
        expect(fetchMock).not.toHaveBeenCalled();
    });
});

describe('short-lived flags', () => {
    it.each([true, false])('round-trips %s for revocation and issuer authorization, with an expiry', async (flag) => {
        const { store, ttls } = stubRedis();
        await setCachedRevocationStatus('7', flag);
        await setCachedIssuerAuthorization('GISSUER', flag);

        expect(store.get(key('revoked', '7'))).toBe(flag ? '1' : '0');
        await expect(getCachedRevocationStatus('7')).resolves.toBe(flag);
        await expect(getCachedIssuerAuthorization('GISSUER')).resolves.toBe(flag);
        expect(ttls.get(key('revoked', '7'))).toBe(REVOCATION_TTL_SECONDS);
        expect(ttls.get(key('issuer', 'GISSUER'))).toBe(REVOCATION_TTL_SECONDS);
    });

    it('is a miss, not an error, when Redis refuses the request or the URL is invalid', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'Unauthorized' }, { status: 401 })));
        await expect(getCachedRevocationStatus('7')).resolves.toBeNull();

        vi.stubEnv('UPSTASH_REDIS_REST_URL', 'not-a-url');
        await expect(getCachedRevocationStatus('7')).resolves.toBeNull();
        await expect(setCachedRevocationStatus('7', true)).resolves.toBeUndefined();
    });

    it('does not log what it was storing when Redis refuses a write', async () => {
        const logged: string[] = [];
        for (const method of ['log', 'info', 'warn', 'error'] as const) {
            vi.spyOn(console, method).mockImplementation((...args) => void logged.push(args.map(String).join(' ')));
        }
        vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'ERR max requests limit' }, { status: 400 })));
        await setLastKnownVerification('7', record());
        vi.restoreAllMocks();

        expect(logged.join()).toContain('ERR max requests limit');
        expect(logged.join()).not.toContain('GSTUDENT');
    });
});

describe('a credential issued without a wallet', () => {
    it('keeps its last known answer for an outage', async () => {
        stubRedis();
        const saved = record({ onChain: { ...record().onChain, student: null } });
        await setLastKnownVerification('7', saved);
        await expect(getLastKnownVerification('7')).resolves.toEqual(saved);
    });
});

describe('a contract switch', () => {
    const OLD = 'CAOCOUFTSF7G2YTHT2W6SD6YDHJY4ZD72U2BVFM3JQ7L4XTENZHGLUKS';
    const NEW = 'CCHPRXMXPLESINFFWNEE2NJLCS5CZXDCBQ46AURMCKWTN4CJOXN6JKGO';

    async function cacheFor(contractId: string) {
        vi.resetModules();
        vi.stubEnv('NEXT_PUBLIC_CREDENTIAL_NFT_CONTRACT', contractId);
        return import('../src/lib/verificationCache');
    }

    it('never answers for the new contract with what the old one said', async () => {
        // Token IDs start again at 1 on every contract, so both have a token 7.
        stubRedis();
        const old = await cacheFor(OLD);
        await old.setCachedImmutableData('7', { onChain: record().onChain });
        await old.setCachedRevocationStatus('7', true);
        await old.setCachedIssuerAuthorization('GISSUER', true);
        await old.setLastKnownVerification('7', record({ revoked: true }));
        await expect(old.getCachedImmutableData('7')).resolves.not.toBeNull();

        const current = await cacheFor(NEW);
        await expect(current.getCachedImmutableData('7')).resolves.toBeNull();
        await expect(current.getCachedRevocationStatus('7')).resolves.toBeNull();
        await expect(current.getCachedIssuerAuthorization('GISSUER')).resolves.toBeNull();
        await expect(current.getLastKnownVerification('7')).resolves.toBeNull();
    });
});
