import { randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { NextRequest } from 'next/server';
import { getClientIp } from './rateLimit';
import { hashAuditValue } from './verificationAudit';
import { WALLET_CHALLENGE_TTL_SECONDS } from './walletOwnership';

/** Stores a single-use challenge for this wallet and returns it. */
export async function createWalletChallenge(
    supabase: SupabaseClient,
    walletAddress: string,
    request: NextRequest,
): Promise<string> {
    const nonce = randomBytes(32).toString('hex');
    const { error } = await supabase.from('wallet_claim_nonces').insert({
        wallet_address: walletAddress,
        nonce,
        expires_at: new Date(Date.now() + WALLET_CHALLENGE_TTL_SECONDS * 1000).toISOString(),
        ip_hash: hashAuditValue(getClientIp(request)),
    });
    if (error) throw error;
    return nonce;
}

/**
 * Spends a challenge in one step, so a repeated request cannot reuse it. False
 * if it was used, has expired, or was made for another wallet.
 */
export async function consumeWalletChallenge(
    supabase: SupabaseClient,
    walletAddress: string,
    nonce: string,
): Promise<boolean> {
    const now = new Date().toISOString();
    const { data, error } = await supabase
        .from('wallet_claim_nonces')
        .update({ consumed_at: now })
        .eq('nonce', nonce)
        .eq('wallet_address', walletAddress)
        .is('consumed_at', null)
        .gt('expires_at', now)
        .select('id')
        .maybeSingle();
    if (error) throw error;
    return Boolean(data);
}
