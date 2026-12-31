import { NextRequest, NextResponse } from 'next/server';
import { enqueueEmail, sendQueuedEmailsSoon } from '@/lib/emailQueue';
import { getServiceRoleClient, requireAdminRequest } from '@/lib/serverAuth';
import { verifyAdminAuthorizationTransaction } from '@/lib/adminAuthorizationVerification';
import { enforceRateLimit } from '@/lib/rateLimit';
import { structuredLog, captureException } from '@/lib/debug';
import { resolveInstitutionOwnerId } from '@/lib/institutionMembership';
import { recordAdminAction } from '@/lib/adminAudit';

export const dynamic = 'force-dynamic';

const ADMIN_UPDATE_AUTHORIZATION_RATE_LIMIT = {
    windowSeconds: 60,
    maxRequests: 60,
    prefix: 'admin-update-authorization',
} as const;

export async function POST(request: NextRequest) {
    const requestId = request.headers.get('x-request-id') || 'unknown';
    try {
        const rateLimitResponse = await enforceRateLimit(request, ADMIN_UPDATE_AUTHORIZATION_RATE_LIMIT);
        if (rateLimitResponse) {
            return rateLimitResponse;
        }

        const adminCheck = await requireAdminRequest(request);
        if (!adminCheck.ok) {
            return NextResponse.json(
                { success: false, error: adminCheck.error },
                { status: adminCheck.status },
            );
        }

        const supabase = getServiceRoleClient();

        const { walletAddress, transactionHash } = await request.json();

        const verification = await verifyAdminAuthorizationTransaction(
            walletAddress,
            transactionHash,
        );
        if (!verification.ok) {
            return NextResponse.json(
                {
                    success: false,
                    error: verification.message,
                    code: verification.code,
                },
                { status: verification.status },
            );
        }

        // Find institution by wallet address and update/verify them
        const { data: institution, error: findError } = await supabase
            .from('institutions')
            .select('*')
            .eq('wallet_address', verification.walletAddress)
            .single();

        if (findError && findError.code !== 'PGRST116') {
            structuredLog('ERROR', 'Error finding institution', requestId, { error: findError });
            return NextResponse.json(
                { success: false, error: 'Failed to find institution' },
                { status: 500 },
            );
        }

        if (institution) {
            // Update existing institution to mark as verified and store transaction hash
            const updateData = {
                verified: true,
                status: 'verified',
                ...(verification.transactionHash
                    ? { authorization_tx_hash: verification.transactionHash }
                    : {}),
            };

            const { error: updateError } = await supabase
                .from('institutions')
                .update(updateData)
                .eq('id', institution.id);

            if (updateError) {
                structuredLog('ERROR', 'Error updating institution', requestId, { error: updateError });
                return NextResponse.json(
                    { success: false, error: 'Failed to update institution' },
                    { status: 500 },
                );
            }

            // Repeating it on an institution that is already verified changes nothing.
            if (verification.transactionHash || institution.status !== 'verified') {
                await recordAdminAction(
                    supabase,
                    {
                        action: 'authorize_institution',
                        actorId: adminCheck.userId,
                        institutionId: institution.id,
                        details: {
                            walletAddress: verification.walletAddress,
                            transactionHash: verification.transactionHash,
                            previousStatus: institution.status,
                        },
                    },
                    requestId,
                );
            }

            // Enqueue verified notification to the institution's owner.
            const ownerId = await resolveInstitutionOwnerId(supabase, institution.id);

            const { data: userProfile } = ownerId
                ? await supabase.from('profiles').select('email').eq('id', ownerId).single()
                : { data: null };

            if (userProfile?.email && institution.status !== 'verified') {
                const queued = await enqueueEmail(supabase, {
                    to: userProfile.email,
                    subject: 'Institution Verified',
                    type: 'verified',
                    userId: ownerId,
                    payload: { institutionName: institution.name },
                });
                // The institution is verified either way.
                if (queued.success) sendQueuedEmailsSoon();
                else captureException(new Error(`Notice could not be queued: ${queued.error}`), { requestId, context: 'POST /api/admin/update-authorization' });
            }

            return NextResponse.json({
                success: true,
                message: 'Institution verified successfully',
                institution,
                transactionHash: verification.transactionHash,
            });
        }

        await recordAdminAction(
            supabase,
            {
                action: 'authorize_institution',
                actorId: adminCheck.userId,
                details: {
                    walletAddress: verification.walletAddress,
                    transactionHash: verification.transactionHash,
                },
            },
            requestId,
        );

        // If no institution found with this wallet, return info but don't fail
        return NextResponse.json({
            success: true,
            message:
                'Wallet authorized on-chain. No institution uses this wallet yet.',
            wallet: verification.walletAddress,
            transactionHash: verification.transactionHash,
        });
    } catch (error) {
        captureException(error, { requestId, context: 'POST /api/admin/update-authorization' });
        return NextResponse.json(
            {
                success: false,
                error: 'Failed to update authorization',
                details: error instanceof Error ? error.message : 'Unknown error',
            },
            { status: 500 },
        );
    }
}
