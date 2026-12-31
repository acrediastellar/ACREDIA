import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getStaffWallets, isValidStellarAddress } from '@/lib/contracts';
import { captureException } from '@/lib/debug';
import { canWrite } from '@/lib/institutionMembership';
import { requireInstitutionMemberRequest } from '@/lib/memberRouteAuth';
import { enforceRateLimit } from '@/lib/rateLimit';
import { listStaffWallets } from '@/lib/staffWallets';
import { consumeWalletChallenge } from '@/lib/walletChallenge';
import { buildStaffWalletMessage, verifyWalletSignature } from '@/lib/walletOwnership';

export const dynamic = 'force-dynamic';

const READ_RATE_LIMIT = { windowSeconds: 60, maxRequests: 60, prefix: 'staff-wallets-read' } as const;
const WRITE_RATE_LIMIT = { windowSeconds: 60, maxRequests: 10, prefix: 'staff-wallets-write' } as const;

const walletAddress = z.string().trim().refine(isValidStellarAddress);
const linkSchema = z.object({
    walletAddress,
    nonce: z.string().min(1).max(200),
    signature: z.string().min(1).max(500),
});
const unlinkSchema = z.object({ walletAddress });

const UNIQUE_VIOLATION = '23505';

function refuse(error: string, status: number) {
    return NextResponse.json({ success: false, error }, { status });
}

/** The people behind the institution's staff wallets, for any member of the team. */
export async function GET(request: NextRequest) {
    const requestId = request.headers.get('x-request-id') || 'unknown';
    try {
        const limited = await enforceRateLimit(request, READ_RATE_LIMIT);
        if (limited) return limited;

        const auth = await requireInstitutionMemberRequest(request);
        if (!auth.ok) return refuse(auth.error, auth.status);

        return NextResponse.json({
            success: true,
            wallets: await listStaffWallets(auth.client, auth.institutionId, auth.userId),
        });
    } catch (error) {
        captureException(error, { requestId, context: 'GET /api/institution/staff-wallets' });
        return refuse('Failed to load the staff wallets', 500);
    }
}

/**
 * Links the caller's own wallet, proven by a signature. It cannot issue yet:
 * an owner still has to add it on-chain with the institution's main wallet.
 */
export async function POST(request: NextRequest) {
    const requestId = request.headers.get('x-request-id') || 'unknown';
    try {
        const limited = await enforceRateLimit(request, WRITE_RATE_LIMIT);
        if (limited) return limited;

        const auth = await requireInstitutionMemberRequest(request);
        if (!auth.ok) return refuse(auth.error, auth.status);
        if (!canWrite(auth.role)) return refuse('Your role is read-only, so it does not need a wallet.', 403);

        const parsed = linkSchema.safeParse(await request.json().catch(() => ({})));
        if (!parsed.success) return refuse('Sign the message in your wallet to link it.', 400);
        const { walletAddress, nonce, signature } = parsed.data;

        const { data: institution, error: institutionError } = await auth.client
            .from('institutions')
            .select('wallet_address')
            .eq('id', auth.institutionId)
            .maybeSingle();
        if (institutionError) throw institutionError;
        if (!institution?.wallet_address) {
            return refuse('Link your institution’s main wallet first.', 409);
        }
        if (institution.wallet_address === walletAddress) {
            return refuse('This is your institution’s main wallet. It can already issue.', 409);
        }

        const message = buildStaffWalletMessage(walletAddress, auth.email ?? '', nonce);
        if (!verifyWalletSignature(walletAddress, message, signature)) {
            // Not 401: the browser client reads that as an expired session.
            return refuse('We could not verify that you control this wallet.', 422);
        }
        if (!(await consumeWalletChallenge(auth.client, walletAddress, nonce))) {
            return refuse('This request has expired. Please try again.', 409);
        }

        const { error } = await auth.client.from('institution_staff_wallets').insert({
            institution_id: auth.institutionId,
            wallet_address: walletAddress,
            auth_user_id: auth.userId,
        });
        if (error?.code === UNIQUE_VIOLATION) {
            const { data: existing, error: existingError } = await auth.client
                .from('institution_staff_wallets')
                .select('auth_user_id')
                .eq('institution_id', auth.institutionId)
                .eq('wallet_address', walletAddress)
                .maybeSingle();
            if (existingError) throw existingError;
            if (existing?.auth_user_id !== auth.userId) {
                return refuse(
                    'This wallet is already linked to someone else on your team. Each person needs their own.',
                    409,
                );
            }
        } else if (error) {
            throw error;
        }

        return NextResponse.json({ success: true, walletAddress });
    } catch (error) {
        captureException(error, { requestId, context: 'POST /api/institution/staff-wallets' });
        return refuse('Failed to link the wallet', 500);
    }
}

/**
 * Forgets who a wallet belongs to. For a wallet linked by mistake: refused
 * while it can issue, and once it has issued, because the name then records
 * who signed those credentials.
 */
export async function DELETE(request: NextRequest) {
    const requestId = request.headers.get('x-request-id') || 'unknown';
    try {
        const limited = await enforceRateLimit(request, WRITE_RATE_LIMIT);
        if (limited) return limited;

        const auth = await requireInstitutionMemberRequest(request);
        if (!auth.ok) return refuse(auth.error, auth.status);

        const parsed = unlinkSchema.safeParse(await request.json().catch(() => ({})));
        if (!parsed.success) return refuse('A valid Stellar wallet address is required', 400);
        const { walletAddress } = parsed.data;

        const [link, institution, issued] = await Promise.all([
            auth.client
                .from('institution_staff_wallets')
                .select('auth_user_id')
                .eq('institution_id', auth.institutionId)
                .eq('wallet_address', walletAddress)
                .maybeSingle(),
            auth.client
                .from('institutions')
                .select('wallet_address')
                .eq('id', auth.institutionId)
                .maybeSingle(),
            auth.client
                .from('credentials')
                .select('id')
                .eq('institution_id', auth.institutionId)
                .eq('issued_by_wallet_address', walletAddress)
                .limit(1),
        ]);
        if (link.error) throw link.error;
        if (institution.error) throw institution.error;
        if (issued.error) throw issued.error;

        if (!link.data) return refuse('This wallet is not linked.', 404);
        if (link.data.auth_user_id !== auth.userId && !auth.canManage) {
            return refuse('Only an owner can unlink someone else’s wallet.', 403);
        }
        if (issued.data?.length) {
            return refuse('This wallet has issued credentials, so its link stays as the record of who signed them.', 409);
        }
        if (institution.data?.wallet_address) {
            const active = await getStaffWallets(institution.data.wallet_address);
            if (active !== 'unsupported' && active.includes(walletAddress)) {
                return refuse('This wallet can still issue. An owner has to remove it on the Team page first.', 409);
            }
        }

        const { error } = await auth.client
            .from('institution_staff_wallets')
            .delete()
            .eq('institution_id', auth.institutionId)
            .eq('wallet_address', walletAddress);
        if (error) throw error;
        return NextResponse.json({ success: true });
    } catch (error) {
        captureException(error, { requestId, context: 'DELETE /api/institution/staff-wallets' });
        return refuse('Failed to unlink the wallet', 500);
    }
}
