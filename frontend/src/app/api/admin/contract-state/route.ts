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

/** What can be recorded, and the contract event that proves each. */
const ACTIONS = {
    pause: { event: 'paused', audit: 'pause_contract' },
    resume: { event: 'unpaused', audit: 'resume_contract' },
    set_guardian: { event: 'guardian_changed', audit: 'set_guardian' },
    cancel_owner_transfer: { event: 'owner_transfer_cancelled', audit: 'cancel_owner_transfer' },
} as const;

const actionSchema = z.object({
    action: z.enum(['pause', 'resume', 'set_guardian', 'cancel_owner_transfer']),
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

/** Records a change to the contract that has already been made on-chain. */
export async function POST(request: NextRequest) {
    const requestId = request.headers.get('x-request-id') || 'unknown';
    try {
        const limited = await enforceRateLimit(request, RATE_LIMIT);
        if (limited) return limited;

        const admin = await requireAdminRequest(request);
        if (!admin.ok) return fail(admin.error, admin.status);

        const parsed = actionSchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return fail(validationMessage(parsed.error), 400);

        const action = ACTIONS[parsed.data.action];
        const verified = await verifyOwnerTransaction(parsed.data.transactionHash, action.event);
        if (!verified.ok) return fail(verified.error, verified.status);

        const details: Record<string, unknown> = {
            reason: parsed.data.reason,
            transactionHash: verified.transactionHash,
        };
        if (parsed.data.action === 'set_guardian') {
            // Read from the contract, not taken from the browser.
            try {
                details.guardian = (await getContractControlsFromChain()).guardian;
            } catch {
                return fail('Could not reach the Stellar network. Try again.', 503);
            }
        }

        const audited = await recordAdminAction(
            getServiceRoleClient(),
            { action: action.audit, actorId: admin.userId, details },
            requestId,
        );
        return NextResponse.json({ success: true, audited });
    } catch (error) {
        captureException(error, { requestId, context: 'POST /api/admin/contract-state' });
        return fail('Failed to record the change', 500);
    }
}
