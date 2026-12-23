import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { recordAdminAction } from '@/lib/adminAudit';
import { isAuthorizedIssuerOnChain } from '@/lib/contractReads';
import { captureException } from '@/lib/debug';
import { verifyOwnerTransaction } from '@/lib/ownerTransaction';
import { enforceRateLimit } from '@/lib/rateLimit';
import { getServiceRoleClient, requireAdminRequest } from '@/lib/serverAuth';
import { validationMessage } from '@/lib/validationMessage';

export const dynamic = 'force-dynamic';

const suspendSchema = z.object({
    reason: z.string().trim().min(5, 'Give a reason of at least 5 characters').max(500),
    /** Absent when the wallet had no issuing rights to withdraw. */
    transactionHash: z.string().optional(),
});

function fail(error: string, status: number) {
    return NextResponse.json({ success: false, error }, { status });
}

/**
 * Marks an institution suspended once the contract no longer authorizes its
 * wallet. The contract is checked, not the browser: a database "suspended"
 * while the wallet can still issue would be a false assurance.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
    const requestId = request.headers.get('x-request-id') || 'unknown';
    try {
        const limited = await enforceRateLimit(request, {
            prefix: 'admin-suspend',
            windowSeconds: 60,
            maxRequests: 30,
        });
        if (limited) return limited;

        const admin = await requireAdminRequest(request);
        if (!admin.ok) return fail(admin.error, admin.status);

        const id = z.string().uuid().safeParse((await context.params).id);
        if (!id.success) return fail('Invalid institution id', 400);

        const parsed = suspendSchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return fail(validationMessage(parsed.error), 400);

        const supabase = getServiceRoleClient();
        const { data: institution, error } = await supabase
            .from('institutions')
            .select('id, wallet_address, status')
            .eq('id', id.data)
            .maybeSingle();
        if (error) throw error;
        if (!institution) return fail('Institution not found', 404);

        let transactionHash: string | null = null;
        if (institution.wallet_address) {
            if (parsed.data.transactionHash) {
                const verified = await verifyOwnerTransaction(
                    parsed.data.transactionHash,
                    'issuer_revoked',
                    institution.wallet_address,
                );
                if (!verified.ok) return fail(verified.error, verified.status);
                transactionHash = verified.transactionHash;
            }

            let stillAuthorized: boolean;
            try {
                stillAuthorized = await isAuthorizedIssuerOnChain(institution.wallet_address);
            } catch {
                return fail('Could not reach the Stellar network. Try again.', 503);
            }
            if (stillAuthorized) {
                return fail('The contract still authorizes this wallet, so it was not suspended', 409);
            }
        }

        const { error: updateError } = await supabase
            .from('institutions')
            .update({ status: 'suspended', verified: false, authorization_tx_hash: null })
            .eq('id', institution.id);
        if (updateError) throw updateError;

        const audited = await recordAdminAction(
            supabase,
            {
                action: 'suspend_institution',
                actorId: admin.userId,
                institutionId: institution.id,
                details: {
                    reason: parsed.data.reason,
                    walletAddress: institution.wallet_address,
                    transactionHash,
                    previousStatus: institution.status,
                },
            },
            requestId,
        );
        return NextResponse.json({ success: true, audited });
    } catch (error) {
        captureException(error, { requestId, context: 'POST /api/admin/institutions/[id]/suspend' });
        return fail('Failed to suspend the institution', 500);
    }
}
