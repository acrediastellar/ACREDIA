/**
 * The app's Upstash Redis client. Server-side only: the token grants full
 * access to the database.
 *
 * The rate limiter (rateLimit.ts) talks to the same database through its own
 * pipeline request, because it has its own fallback and health reporting.
 */
import { Redis } from '@upstash/redis';

const REQUEST_TIMEOUT_MS = 3_000;

let cached: { url: string; token: string; client: Redis } | null = null;

/**
 * Returns the client, or `null` when Upstash is not configured. Throws when
 * the configured URL is not a valid https URL.
 */
export function getRedis(): Redis | null {
    const url = process.env.UPSTASH_REDIS_REST_URL?.trim().replace(/\/$/, '');
    const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
    if (!url || !token) return null;

    if (cached?.url !== url || cached.token !== token) {
        cached = {
            url,
            token,
            client: new Redis({
                url,
                token,
                // Return strings exactly as stored. By default "1" comes back
                // as the number 1, which breaks callers comparing strings.
                automaticDeserialization: false,
                responseEncoding: false,
                enableTelemetry: false,
                // One bounded attempt: a slow cache must not hold up a request.
                retry: false,
                // A function, so every request gets its own timeout.
                signal: () => AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            }),
        };
    }
    return cached.client;
}
