import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { isValidStellarAddress } from '@/lib/contracts';
import { captureException } from '@/lib/debug';
import { enforceRateLimit } from '@/lib/rateLimit';
import { getServiceRoleClient } from '@/lib/serverAuth';
import { requireStudent } from '@/lib/studentRouteAuth';
import { consumeWalletChallenge } from '@/lib/walletChallenge';
import { buildStudentWalletMessage, verifyWalletSignature } from '@/lib/walletOwnership';

export const dynamic = 'force-dynamic';

const RATE_LIMIT = { windowSeconds: 60, maxRequests: 10, prefix: 'student-wallet' } as const;

const linkSchema = z.object({
    walletAddress: z.string().trim().refine(isValidStellarAddress),
    nonce: z.string().min(1).max(200),
    signature: z.string().min(1).max(500),
});

const UNIQUE_VIOLATION = '23505';

/** Links the wallet that signed the challenge, replacing any earlier one. */
export async function POST(request: NextRequest) {
    const requestId = request.headers.get('x-request-id') || 'unknown';
    const refuse = (error: string, status: number) =>
        NextResponse.json({ success: false, error }, { status });
    try {
        const limited = await enforceRateLimit(request, RATE_LIMIT);
        if (limited) return limited;

        const auth = await requireStudent(request);
        if (!auth.ok) return auth.response;

        const parsed = linkSchema.safeParse(await request.json().catch(() => ({})));
        if (!parsed.success) return refuse('Sign the message in your wallet to link it.', 400);
        const { walletAddress, nonce, signature } = parsed.data;

        const message = buildStudentWalletMessage(walletAddress, auth.email, nonce);
        if (!verifyWalletSignature(walletAddress, message, signature)) {
            // Not 401: the browser client reads that as an expired session.
            return refuse('We could not verify that you control this wallet.', 422);
        }

        const supabase = getServiceRoleClient();
        if (!(await consumeWalletChallenge(supabase, walletAddress, nonce))) {
            return refuse('This request has expired. Please try again.', 409);
        }

        const { error } = await supabase
            .from('student_wallets')
            .upsert(
                {
                    auth_user_id: auth.userId,
                    wallet_address: walletAddress,
                    linked_at: new Date().toISOString(),
                },
                { onConflict: 'auth_user_id' },
            );
        if (error?.code === UNIQUE_VIOLATION) {
            return refuse('This wallet is already linked to another Acredia account.', 409);
        }
        if (error) throw error;

        return NextResponse.json({ success: true, walletAddress });
    } catch (error) {
        captureException(error, { requestId, context: 'POST /api/student/wallet' });
        return refuse('Failed to link the wallet', 500);
    }
}

/** Unlinks the wallet. Credentials already issued to it do not change. */
export async function DELETE(request: NextRequest) {
    const requestId = request.headers.get('x-request-id') || 'unknown';
    try {
        const limited = await enforceRateLimit(request, RATE_LIMIT);
        if (limited) return limited;

        const auth = await requireStudent(request);
        if (!auth.ok) return auth.response;

        const { error } = await getServiceRoleClient()
            .from('student_wallets')
            .delete()
            .eq('auth_user_id', auth.userId);
        if (error) throw error;
        return NextResponse.json({ success: true });
    } catch (error) {
        captureException(error, { requestId, context: 'DELETE /api/student/wallet' });
        return NextResponse.json({ success: false, error: 'Failed to unlink the wallet' }, { status: 500 });
    }
}
