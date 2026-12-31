import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { isValidStellarAddress } from '@/lib/contracts';
import { captureException } from '@/lib/debug';
import { canWrite } from '@/lib/institutionMembership';
import { requireInstitutionMemberRequest } from '@/lib/memberRouteAuth';
import { enforceRateLimit } from '@/lib/rateLimit';
import { createWalletChallenge } from '@/lib/walletChallenge';
import { buildStaffWalletMessage } from '@/lib/walletOwnership';

export const dynamic = 'force-dynamic';

const RATE_LIMIT = { windowSeconds: 60, maxRequests: 10, prefix: 'staff-wallet-challenge' } as const;

const requestSchema = z.object({
    walletAddress: z.string().trim().refine(isValidStellarAddress),
});

/** Issues the single-use message a member of staff signs before their wallet is linked. */
export async function POST(request: NextRequest) {
    const requestId = request.headers.get('x-request-id') || 'unknown';
    const refuse = (error: string, status: number) =>
        NextResponse.json({ success: false, error }, { status });
    try {
        const limited = await enforceRateLimit(request, RATE_LIMIT);
        if (limited) return limited;

        const auth = await requireInstitutionMemberRequest(request);
        if (!auth.ok) return refuse(auth.error, auth.status);
        if (!canWrite(auth.role)) return refuse('Your role is read-only, so it does not need a wallet.', 403);

        const parsed = requestSchema.safeParse(await request.json().catch(() => ({})));
        if (!parsed.success) return refuse('A valid Stellar wallet address is required', 400);

        const { walletAddress } = parsed.data;
        const nonce = await createWalletChallenge(auth.client, walletAddress, request);
        return NextResponse.json({
            success: true,
            nonce,
            message: buildStaffWalletMessage(walletAddress, auth.email ?? '', nonce),
        });
    } catch (error) {
        captureException(error, { requestId, context: 'POST /api/institution/staff-wallets/challenge' });
        return refuse('Failed to start linking the wallet', 500);
    }
}
