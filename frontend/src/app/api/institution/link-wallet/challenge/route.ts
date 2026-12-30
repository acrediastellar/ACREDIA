import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { isValidStellarAddress } from '@/lib/contracts';
import { captureException } from '@/lib/debug';
import { canWrite } from '@/lib/institutionMembership';
import { enforceRateLimit } from '@/lib/rateLimit';
import { getServiceRoleClient, requireInstitutionRequest } from '@/lib/serverAuth';
import { createWalletChallenge } from '@/lib/walletChallenge';
import { buildInstitutionWalletMessage } from '@/lib/walletOwnership';

export const dynamic = 'force-dynamic';

const CHALLENGE_RATE_LIMIT = {
    windowSeconds: 60,
    maxRequests: 10,
    prefix: 'institution-link-wallet-challenge',
} as const;

const requestSchema = z.object({
    walletAddress: z.string().trim().refine(isValidStellarAddress, 'Not a valid Stellar address'),
});

/**
 * Issues the single-use message an institution's wallet signs before
 * `/api/institution/link-wallet` accepts it.
 */
export async function POST(request: NextRequest) {
    const requestId = request.headers.get('x-request-id') || 'unknown';
    try {
        const rateLimitResponse = await enforceRateLimit(request, CHALLENGE_RATE_LIMIT);
        if (rateLimitResponse) return rateLimitResponse;

        const authCheck = await requireInstitutionRequest(request);
        if (!authCheck.ok) {
            return NextResponse.json(
                { success: false, error: authCheck.error },
                { status: authCheck.status },
            );
        }
        if (!authCheck.memberRole || !canWrite(authCheck.memberRole)) {
            return NextResponse.json(
                { success: false, error: 'Your role does not permit changing the wallet' },
                { status: 403 },
            );
        }

        const parsed = requestSchema.safeParse(await request.json().catch(() => ({})));
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: 'A valid Stellar wallet address is required' },
                { status: 400 },
            );
        }

        const { walletAddress } = parsed.data;
        const nonce = await createWalletChallenge(getServiceRoleClient(), walletAddress, request);

        return NextResponse.json({
            success: true,
            nonce,
            message: buildInstitutionWalletMessage(walletAddress, nonce),
        });
    } catch (error) {
        captureException(error, { requestId, context: 'POST /api/institution/link-wallet/challenge' });
        return NextResponse.json(
            { success: false, error: 'Failed to start linking the wallet' },
            { status: 500 },
        );
    }
}
