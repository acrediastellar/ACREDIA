import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { isValidStellarAddress } from '@/lib/contracts';
import { captureException } from '@/lib/debug';
import { enforceRateLimit } from '@/lib/rateLimit';
import { getServiceRoleClient } from '@/lib/serverAuth';
import { requireStudent } from '@/lib/studentRouteAuth';
import { createWalletChallenge } from '@/lib/walletChallenge';
import { buildStudentWalletMessage } from '@/lib/walletOwnership';

export const dynamic = 'force-dynamic';

const RATE_LIMIT = { windowSeconds: 60, maxRequests: 10, prefix: 'student-wallet-challenge' } as const;

const requestSchema = z.object({
    walletAddress: z.string().trim().refine(isValidStellarAddress, 'Not a valid Stellar address'),
});

/** Issues the single-use message a student's wallet signs before it is linked. */
export async function POST(request: NextRequest) {
    const requestId = request.headers.get('x-request-id') || 'unknown';
    try {
        const limited = await enforceRateLimit(request, RATE_LIMIT);
        if (limited) return limited;

        const auth = await requireStudent(request);
        if (!auth.ok) return auth.response;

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
            message: buildStudentWalletMessage(walletAddress, auth.email, nonce),
        });
    } catch (error) {
        captureException(error, { requestId, context: 'POST /api/student/wallet/challenge' });
        return NextResponse.json({ success: false, error: 'Failed to start linking the wallet' }, { status: 500 });
    }
}
