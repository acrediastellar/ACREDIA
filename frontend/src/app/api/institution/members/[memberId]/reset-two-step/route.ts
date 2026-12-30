import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { enforceRateLimit } from '@/lib/rateLimit';
import { captureException, structuredLog } from '@/lib/debug';
import { requireInstitutionMemberRequest } from '@/lib/memberRouteAuth';
import { resetMemberSecondStep, SecondStepResetError } from '@/lib/secondStepReset';

export const dynamic = 'force-dynamic';

const RESET_RATE_LIMIT = {
    windowSeconds: 3600,
    maxRequests: 10,
    prefix: 'institution-member-reset-two-step',
} as const;

const idSchema = z.string().uuid();

/**
 * POST /api/institution/members/[memberId]/reset-two-step: owners only, for a
 * colleague who lost their phone.
 */
export async function POST(
    request: NextRequest,
    context: { params: Promise<{ memberId: string }> },
) {
    const requestId = request.headers.get('x-request-id') || 'unknown';

    try {
        const rateLimitResponse = await enforceRateLimit(request, RESET_RATE_LIMIT);
        if (rateLimitResponse) return rateLimitResponse;

        const auth = await requireInstitutionMemberRequest(request, { manage: true });
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
        }

        const memberId = idSchema.safeParse((await context.params).memberId);
        if (!memberId.success) {
            return NextResponse.json({ success: false, error: 'Invalid member id' }, { status: 400 });
        }

        const member = await resetMemberSecondStep(auth.client, {
            institutionId: auth.institutionId,
            memberId: memberId.data,
            actorId: auth.userId,
        });

        const { error: auditError } = await auth.client.from('admin_audit_logs').insert({
            action: 'reset_two_step',
            target_institution_id: auth.institutionId,
            new_poc_id: member.userId,
            new_poc_email: member.email,
            details: { actorUserId: auth.userId, memberId: memberId.data, selfService: true },
        });
        if (auditError) {
            structuredLog('ERROR', 'Failed to record a two-step login reset', requestId, { error: auditError });
            captureException(auditError, { requestId, context: 'reset two-step: audit' });
        }

        return NextResponse.json({ success: true });
    } catch (error) {
        if (error instanceof SecondStepResetError) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status });
        }
        captureException(error, { requestId, context: 'POST /api/institution/members/[memberId]/reset-two-step' });
        return NextResponse.json(
            { success: false, error: 'Could not reset two-step login. Try again.' },
            { status: 500 },
        );
    }
}
