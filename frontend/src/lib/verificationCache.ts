/**
 * Shared verification result cache — Issue #228.
 *
 * Caches the on-chain credential record (hash, wallets, dates), which never
 * changes once written.
 *
 * Revocation status and issuer authorization can change, so they are stored
 * with a much shorter TTL: a revocation, or an issuer losing authorization,
 * reaches verifiers within its documented window. Expiry is not cached at all;
 * the route re-evaluates it against the clock on every request.
 *
 * The cache is backed by the same Upstash Redis instance used for rate
 * limiting (see redis.ts). If Upstash is not configured or is temporarily
 * unreachable every function returns `null`, which callers treat as a cache
 * miss and fall back to a live chain read.
 */

import { captureException, recordMetric } from './debug';
import type { OnChainCredential } from './contractReads';
import { getRedis } from './redis';
import { runtimeConfig } from './runtimeConfig';

// ---------------------------------------------------------------------------
// TTLs
// ---------------------------------------------------------------------------

/** The on-chain credential record is immutable once written. */
const IMMUTABLE_TTL_SECONDS = 4 * 60 * 60; // 4 hours

/** Revocation and issuer authorization can change — keep the stale window short. */
export const REVOCATION_TTL_SECONDS = 45;

/**
 * How long the last known answer is kept for use during an outage (issue
 * #313). Older than this, "we cannot check right now" is the honest answer.
 */
export const LAST_KNOWN_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days

// ---------------------------------------------------------------------------
// Redis helpers: a failure is reported, then treated as a cache miss
// ---------------------------------------------------------------------------

/**
 * Upstash's errors quote the whole command, which here includes students'
 * wallet addresses. Report only the reason, which comes first.
 */
function reportRedisError(err: unknown, context: string, key: string): void {
    const message = err instanceof Error ? err.message : String(err);
    captureException(new Error(message.split(', command was:')[0]), { context, key });
}

async function redisGet(key: string): Promise<string | null> {
    try {
        return (await getRedis()?.get<string>(key)) ?? null;
    } catch (err) {
        reportRedisError(err, 'verificationCache.redisGet', key);
        return null;
    }
}

async function redisSet(key: string, value: string, ttlSeconds: number): Promise<void> {
    try {
        await getRedis()?.set(key, value, { ex: ttlSeconds });
    } catch (err) {
        // A write failure just means a future cache miss.
        reportRedisError(err, 'verificationCache.redisSet', key);
    }
}

// ---------------------------------------------------------------------------
// Cache key builders
// ---------------------------------------------------------------------------

/**
 * Every key names the contract it was read from. Token IDs start again at 1 on
 * each contract, so without it a new contract would answer with what the
 * previous one said about the same number.
 */
function cacheKey(kind: string, id: string): string {
    return `verify:${runtimeConfig.contracts.CREDENTIAL_NFT}:${kind}:${id}`;
}

function immutableKey(tokenId: string): string {
    return cacheKey('immutable', tokenId);
}

function revocationKey(tokenId: string): string {
    return cacheKey('revoked', tokenId);
}

function issuerKey(issuerAddress: string): string {
    return cacheKey('issuer', issuerAddress);
}

function lastKnownKey(tokenId: string): string {
    return cacheKey('last-known', tokenId);
}

function revokedSeenKey(tokenId: string): string {
    return cacheKey('revoked-seen', tokenId);
}

// ---------------------------------------------------------------------------
// Immutable verification data (the on-chain credential record)
// ---------------------------------------------------------------------------

export interface CachedImmutableData {
    onChain: OnChainCredential;
}

/**
 * Returns the cached immutable verification data for `tokenId`, or `null` on
 * a miss / parse error / Redis unavailability.
 */
export async function getCachedImmutableData(
    tokenId: string,
): Promise<CachedImmutableData | null> {
    const raw = await redisGet(immutableKey(tokenId));
    if (!raw) return null;

    try {
        const parsed = JSON.parse(raw) as CachedImmutableData;
        recordMetric('verification.cache.hit', 1, { kind: 'immutable', tokenId });
        return parsed;
    } catch {
        return null;
    }
}

/**
 * Stores the immutable verification data for `tokenId` with a long TTL.
 * Never throws — a write failure is silently ignored.
 */
export async function setCachedImmutableData(
    tokenId: string,
    data: CachedImmutableData,
): Promise<void> {
    await redisSet(immutableKey(tokenId), JSON.stringify(data), IMMUTABLE_TTL_SECONDS);
    recordMetric('verification.cache.write', 1, { kind: 'immutable', tokenId });
}

// ---------------------------------------------------------------------------
// Revocation status (short TTL — must not serve stale revocations too long)
// ---------------------------------------------------------------------------

/**
 * Returns the cached revocation flag, or `null` if not cached.
 * `null` means: re-fetch from the live source.
 */
export async function getCachedRevocationStatus(
    tokenId: string,
): Promise<boolean | null> {
    const raw = await redisGet(revocationKey(tokenId));
    if (raw === null) return null;

    // Stored as the string "1" (revoked) or "0" (not revoked).
    const value = raw === '1' ? true : raw === '0' ? false : null;
    if (value !== null) {
        recordMetric('verification.cache.hit', 1, { kind: 'revocation', tokenId });
    }
    return value;
}

/**
 * Stores the revocation flag with a short TTL.
 * Never throws.
 */
export async function setCachedRevocationStatus(
    tokenId: string,
    revoked: boolean,
): Promise<void> {
    await redisSet(revocationKey(tokenId), revoked ? '1' : '0', REVOCATION_TTL_SECONDS);
    recordMetric('verification.cache.write', 1, { kind: 'revocation', tokenId });
}

// ---------------------------------------------------------------------------
// Issuer authorization (short TTL — an issuer can be de-authorized)
// ---------------------------------------------------------------------------

/** Returns the cached `is_authorized_issuer` answer, or `null` if not cached. */
export async function getCachedIssuerAuthorization(issuerAddress: string): Promise<boolean | null> {
    const raw = await redisGet(issuerKey(issuerAddress));
    const value = raw === '1' ? true : raw === '0' ? false : null;
    if (value !== null) {
        recordMetric('verification.cache.hit', 1, { kind: 'issuer' });
    }
    return value;
}

/** Stores the `is_authorized_issuer` answer with a short TTL. Never throws. */
export async function setCachedIssuerAuthorization(
    issuerAddress: string,
    authorized: boolean,
): Promise<void> {
    await redisSet(issuerKey(issuerAddress), authorized ? '1' : '0', REVOCATION_TTL_SECONDS);
    recordMetric('verification.cache.write', 1, { kind: 'issuer' });
}

// ---------------------------------------------------------------------------
// Last known answer (served, clearly dated, only when the chain is unreachable)
// ---------------------------------------------------------------------------

/** The last complete answer read from the chain, and when it was confirmed. */
export interface LastKnownVerification {
    onChain: OnChainCredential;
    revoked: boolean;
    issuerAuthorized: boolean;
    /**
     * Unix milliseconds at which every field was last confirmed from the
     * chain: the oldest of its parts, never newer than the truth.
     */
    checkedAt: number;
}

function isLastKnownVerification(value: unknown): value is LastKnownVerification {
    if (!value || typeof value !== 'object') return false;
    const record = value as Record<string, unknown>;
    const onChain = record.onChain as Record<string, unknown> | null | undefined;
    return (
        typeof record.revoked === 'boolean' &&
        typeof record.issuerAuthorized === 'boolean' &&
        typeof record.checkedAt === 'number' &&
        Number.isFinite(record.checkedAt) &&
        record.checkedAt > 0 &&
        !!onChain &&
        typeof onChain === 'object' &&
        typeof onChain.hash === 'string' &&
        onChain.hash.length > 0 &&
        typeof onChain.issuer === 'string' &&
        (onChain.student === null || typeof onChain.student === 'string') &&
        typeof onChain.issuedAt === 'number' &&
        (onChain.expiresAt === null || typeof onChain.expiresAt === 'number')
    );
}

/**
 * The last known answer for `tokenId`, or null when there is none or it
 * cannot be trusted (unreadable, malformed). Never throws.
 *
 * A credential ever seen revoked is reported revoked, whatever the record
 * says: revocation is permanent on the contract, and two record writes can
 * land out of order, so an older "not revoked" may have overwritten a newer
 * "revoked". The separate, write-once flag closes that gap.
 */
export async function getLastKnownVerification(tokenId: string): Promise<LastKnownVerification | null> {
    const [raw, revokedSeen] = await Promise.all([redisGet(lastKnownKey(tokenId)), redisGet(revokedSeenKey(tokenId))]);
    if (!raw) return null;

    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return null;
    }
    if (!isLastKnownVerification(parsed)) return null;

    return revokedSeen === '1' ? { ...parsed, revoked: true } : parsed;
}

/** Stores the last known answer for `tokenId`. Never throws. */
export async function setLastKnownVerification(tokenId: string, data: LastKnownVerification): Promise<void> {
    await Promise.all([
        redisSet(lastKnownKey(tokenId), JSON.stringify(data), LAST_KNOWN_TTL_SECONDS),
        // Only ever set, never cleared: see getLastKnownVerification.
        data.revoked ? redisSet(revokedSeenKey(tokenId), '1', LAST_KNOWN_TTL_SECONDS) : Promise.resolve(),
    ]);
    recordMetric('verification.cache.write', 1, { kind: 'last-known', tokenId });
}

// ---------------------------------------------------------------------------
// Documented TTLs (for HTTP Cache-Control header in the route)
// ---------------------------------------------------------------------------

/** Maximum seconds a CDN/browser may cache a verification response. */
export const RESPONSE_CACHE_MAX_AGE_SECONDS = REVOCATION_TTL_SECONDS;
