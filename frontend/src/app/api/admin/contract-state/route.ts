import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { recordAdminAction } from '@/lib/adminAudit';
import { getContractControlsFromChain } from '@/lib/contractReads';
import { captureException } from '@/lib/debug';
import { verifyOwnerTransaction } from '@/lib/ownerTransaction';
import { enforceRateLimit } from '@/lib/rateLimit';
import { getServiceRoleClient, requireAdminRequest } from '@/lib/serverAuth';
import { validationMessage } from '@/lib/validationMessage';

export const dynamic = 'force-dynamic';

const pauseSchema = z.object({
    paused: z.boolean(),
    reason: z.string().trim().min(5, 'Give a reason of at least 5 characters').max(500),
    transactionHash: z.string(),
});

const RATE_LIMIT = { prefix: 'admin-contract-state', windowSeconds: 60, maxRequests: 60 } as const;

function fail(error: string, status: number) {
    return NextResponse.json({ success: false, error }, { status });
}

/** The contract's owner, pause state and pending changes, read from the chain. */
export async function GET(request: NextRequest) {
    const limited = await enforceRateLimit(request, RATE_LIMIT);
    if (limited) return limited;

    const admin = await requireAdminRequest(request);
    if (!admin.ok) return fail(admin.error, admin.status);

    try {
        return NextResponse.json({ success: true, contract: await getContractControlsFromChain() });
    } catch (error) {
        captureException(error, { context: 'GET /api/admin/contract-state' });
        return fail('Could not read the contract from the Stellar network', 503);
    }
}

/** Records a pause or resume the owner has already made on-chain. */
export async function POST(request: NextRequest) {
    const requestId = request.headers.get('x-request-id') || 'unknown';
    try {
        const limited = await enforceRateLimit(request, RATE_LIMIT);
        if (limited) return limited;

        const admin = await requireAdminRequest(request);
        if (!admin.ok) return fail(admin.error, admin.status);

        const parsed = pauseSchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return fail(validationMessage(parsed.error), 400);

        const { paused, reason } = parsed.data;
        const verified = await verifyOwnerTransaction(
            parsed.data.transactionHash,
            paused ? 'paused' : 'unpaused',
        );
        if (!verified.ok) return fail(verified.error, verified.status);

        const audited = await recordAdminAction(
            getServiceRoleClient(),
            {
                action: paused ? 'pause_contract' : 'resume_contract',
                actorId: admin.userId,
                details: { reason, transactionHash: verified.transactionHash },
            },
            requestId,
        );
        return NextResponse.json({ success: true, audited });
    } catch (error) {
        captureException(error, { requestId, context: 'POST /api/admin/contract-state' });
        return fail('Failed to record the change', 500);
    }
}
