import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { captureException } from './debug';
import { getRedis } from './redis';
import { runtimeConfig } from './runtimeConfig';

/**
 * The public issuer trust registry (Issue #171): verified institutions, with
 * public, non-personal columns only. Read by GET /api/issuers and rendered
 * into the /issuers page (review §4.5).
 */

export interface PublicIssuer {
    id: string;
    name: string;
    wallet_address: string | null;
    authorization_tx_hash: string | null;
    /** ISO timestamp (created_at of the institution row). */
    verified_at: string;
}

interface IssuerRow {
    id: string;
    name: string;
    wallet_address: string | null;
    authorization_tx_hash: string | null;
    created_at: string;
}

/** The longest the /issuers page may keep showing an institution after it is suspended. */
export const ISSUER_REGISTRY_MAX_AGE_SECONDS = 60;

/**
 * Verified institutions, newest first. Throws on a database error.
 *
 * email is never selected (PII); name and wallet are public business
 * identifiers.
 */
export async function fetchVerifiedIssuers(client: SupabaseClient): Promise<PublicIssuer[]> {
    const { data, error } = await client
        .from('institutions')
        .select('id, name, wallet_address, authorization_tx_hash, created_at')
        .eq('verified', true)
        .order('created_at', { ascending: false });

    if (error) throw error;

    return ((data ?? []) as IssuerRow[]).map((row) => ({
        id: row.id,
        name: row.name,
        wallet_address: row.wallet_address,
        authorization_tx_hash: row.authorization_tx_hash,
        verified_at: row.created_at,
    }));
}

/** An anon-key client: the registry is public data under RLS. */
export function createRegistryClient(fetchImpl?: typeof fetch): SupabaseClient | null {
    const { url, anonKey } = runtimeConfig.supabase;
    if (!url || !anonKey) return null;

    return createClient(url, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false },
        ...(fetchImpl ? { global: { fetch: fetchImpl } } : {}),
    });
}

/** The list saved for this database, or null when there is none or Redis fails. */
async function readSavedIssuers(key: string): Promise<PublicIssuer[] | null> {
    try {
        const saved = await getRedis()?.get<string>(key);
        return saved ? (JSON.parse(saved) as PublicIssuer[]) : null;
    } catch (error) {
        captureException(error, { context: 'issuers page: reading the saved registry' });
        return null;
    }
}

async function saveIssuers(key: string, issuers: PublicIssuer[]): Promise<void> {
    try {
        await getRedis()?.set(key, JSON.stringify(issuers), { ex: ISSUER_REGISTRY_MAX_AGE_SECONDS });
    } catch (error) {
        captureException(error, { context: 'issuers page: saving the registry' });
    }
}

/**
 * The registry for server-rendering /issuers, or null if it cannot be read
 * right now; the page then loads it in the browser from /api/issuers.
 *
 * Saved in Redis so page views do not each query the database. Redis deletes
 * the list when its time is up. Next's own cache would instead serve an expired
 * list once more, however old, and show a suspended institution as verified.
 */
export async function loadVerifiedIssuersForPage(): Promise<PublicIssuer[] | null> {
    const client = createRegistryClient((input, init) =>
        // Bounded, so a slow database delays the page by seconds at most.
        fetch(input, { ...init, cache: 'no-store', signal: AbortSignal.timeout(3_000) }),
    );
    if (!client) return null;

    const key = `issuers:${runtimeConfig.supabase.url}`;
    const saved = await readSavedIssuers(key);
    if (saved) return saved;

    try {
        const issuers = await fetchVerifiedIssuers(client);
        await saveIssuers(key, issuers);
        return issuers;
    } catch (error) {
        captureException(error, { context: 'issuers page: server-rendered registry' });
        return null;
    }
}
