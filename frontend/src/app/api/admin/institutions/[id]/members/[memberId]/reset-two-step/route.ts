import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { recordAdminAction } from '@/lib/adminAudit';
import { captureException } from '@/lib/debug';
import { enforceRateLimit } from '@/lib/rateLimit';
import { resetMemberSecondStep, SecondStepResetError } from '@/lib/secondStepReset';
import { getServiceRoleClient, requireAdminRequest } from '@/lib/serverAuth';

export const dynamic = 'force-dynamic';

const RESET_RATE_LIMIT = {
    windowSeconds: 3600,
    maxRequests: 20,
    prefix: 'admin-member-reset-two-step',
} as const;

const paramsSchema = z.object({ id: z.string().uuid(), memberId: z.string().uuid() });
const bodySchema = z.object({ verificationMethod: z.string().trim().min(5).max(500) });

/**
 * POST /api/admin/institutions/[id]/members/[memberId]/reset-two-step: for a
 * member with no owner to ask. The administrator records how they checked who
 * is asking (docs/support-procedures.md).
 */
export async function POST(
    request: NextRequest,
    context: { params: Promise<{ id: string; memberId: string }> },
) {
    const requestId = request.headers.get('x-request-id') || 'unknown';

    try {
        const rateLimitResponse = await enforceRateLimit(request, RESET_RATE_LIMIT);
        if (rateLimitResponse) return rateLimitResponse;

        const auth = await requireAdminRequest(request);
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
        }

        const params = paramsSchema.safeParse(await context.params);
        if (!params.success) {
            return NextResponse.json({ success: false, error: 'Invalid institution or member id' }, { status: 400 });
        }
        const body = bodySchema.safeParse(await request.json().catch(() => ({})));
        if (!body.success) {
            return NextResponse.json(
                { success: false, error: 'Say how you checked who is asking (at least 5 characters).' },
                { status: 400 },
            );
        }

        const supabase = getServiceRoleClient();
        const member = await resetMemberSecondStep(supabase, {
            institutionId: params.data.id,
            memberId: params.data.memberId,
            actorId: auth.userId,
        });

        await recordAdminAction(
            supabase,
            {
                action: 'reset_two_step',
                actorId: auth.userId,
                institutionId: params.data.id,
                subject: member,
                details: {
                    memberId: params.data.memberId,
                    verificationMethod: body.data.verificationMethod,
                },
            },
            requestId,
        );

        return NextResponse.json({ success: true });
    } catch (error) {
        if (error instanceof SecondStepResetError) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status });
        }
        captureException(error, {
            requestId,
            context: 'POST /api/admin/institutions/[id]/members/[memberId]/reset-two-step',
        });
        return NextResponse.json(
            { success: false, error: 'Could not reset two-step login. Try again.' },
            { status: 500 },
        );
    }
}
