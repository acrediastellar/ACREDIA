import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { recordAdminAction } from '@/lib/adminAudit';
import { captureException } from '@/lib/debug';
import { verifyOwnerTransaction } from '@/lib/ownerTransaction';
import { enforceRateLimit } from '@/lib/rateLimit';
import { getServiceRoleClient, requireAdminRequest } from '@/lib/serverAuth';
import { validationMessage } from '@/lib/validationMessage';

export const dynamic = 'force-dynamic';

const revokeSchema = z.object({
    reason: z.string().trim().min(5, 'Give a reason of at least 5 characters').max(500),
    transactionHash: z.string(),
});

function fail(error: string, status: number) {
    return NextResponse.json({ success: false, error }, { status });
}

/** Records a platform revocation the contract has already made (docs/decisions/0004). */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
    const requestId = request.headers.get('x-request-id') || 'unknown';
    try {
        const limited = await enforceRateLimit(request, {
            prefix: 'admin-credential-revoke',
            windowSeconds: 60,
            maxRequests: 30,
        });
        if (limited) return limited;

        const admin = await requireAdminRequest(request);
        if (!admin.ok) return fail(admin.error, admin.status);

        const id = z.string().uuid().safeParse((await context.params).id);
        if (!id.success) return fail('Invalid credential id', 400);

        const parsed = revokeSchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return fail(validationMessage(parsed.error), 400);

        const supabase = getServiceRoleClient();
        const { data: credential, error } = await supabase
            .from('credentials')
            .select('id, token_id, institution_id')
            .eq('id', id.data)
            .maybeSingle();
        if (error) throw error;
        if (!credential) return fail('Credential not found', 404);

        const verified = await verifyOwnerTransaction(
            parsed.data.transactionHash,
            'credential_revoked_by_owner',
            credential.token_id,
        );
        if (!verified.ok) return fail(verified.error, verified.status);

        const { error: updateError } = await supabase
            .from('credentials')
            .update({
                revoked: true,
                revoked_at: verified.closedAtIso,
                revocation_source: 'platform',
            })
            .eq('id', credential.id);
        if (updateError) throw updateError;

        const audited = await recordAdminAction(
            supabase,
            {
                action: 'revoke_credential',
                actorId: admin.userId,
                institutionId: credential.institution_id,
                details: {
                    reason: parsed.data.reason,
                    tokenId: credential.token_id,
                    transactionHash: verified.transactionHash,
                },
            },
            requestId,
        );
        return NextResponse.json({ success: true, audited });
    } catch (error) {
        captureException(error, { requestId, context: 'POST /api/admin/credentials/[id]/revoke' });
        return fail('Failed to record the revocation', 500);
    }
}
