import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { captureException } from '@/lib/debug';
import { canWrite } from '@/lib/institutionMembership';
import { inviteRedirect, requireInstitutionMemberRequest } from '@/lib/memberRouteAuth';
import { enforceRateLimit } from '@/lib/rateLimit';
import { INVITABLE_STUDENT_COLUMNS, inviteStudent, StudentAccountError } from '@/lib/studentAccount';

export const dynamic = 'force-dynamic';

const STUDENT_INVITE_RATE_LIMIT = {
    windowSeconds: 60,
    maxRequests: 20,
    prefix: 'institution-student-invite',
} as const;

const idSchema = z.string().uuid();

/**
 * Emails one of the calling institution's students a link to set up their
 * account, or sends it again. The response never contains the link.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
    const requestId = request.headers.get('x-request-id') || 'unknown';

    try {
        const rateLimitResponse = await enforceRateLimit(request, STUDENT_INVITE_RATE_LIMIT);
        if (rateLimitResponse) return rateLimitResponse;

        const auth = await requireInstitutionMemberRequest(request);
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
        }
        if (!canWrite(auth.role)) {
            return NextResponse.json(
                { success: false, error: 'Your role does not permit inviting students' },
                { status: 403 },
            );
        }

        const parsedId = idSchema.safeParse((await context.params).id);
        if (!parsedId.success) {
            return NextResponse.json({ success: false, error: 'Invalid student id' }, { status: 400 });
        }

        const { data: student, error } = await auth.client
            .from('students')
            .select(INVITABLE_STUDENT_COLUMNS)
            .eq('id', parsedId.data)
            .eq('institution_id', auth.institutionId)
            .maybeSingle();
        if (error) throw error;
        if (!student) {
            return NextResponse.json({ success: false, error: 'Student not found' }, { status: 404 });
        }
        if (student.status === 'deactivated') {
            return NextResponse.json(
                {
                    success: false,
                    error: 'This student is deactivated. Reactivate them before sending an invitation.',
                },
                { status: 409 },
            );
        }

        const outcome = await inviteStudent(auth.client, {
            student,
            institutionId: auth.institutionId,
            actorId: auth.userId,
            redirectTo: inviteRedirect(request),
        });
        return NextResponse.json({ success: true, outcome, email: student.email });
    } catch (error) {
        if (error instanceof StudentAccountError) {
            return NextResponse.json(
                { success: false, error: error.message },
                { status: error.status },
            );
        }
        captureException(error, { context: 'institutionStudentInvite', requestId });
        return NextResponse.json(
            { success: false, error: 'Failed to send the invitation' },
            { status: 500 },
        );
    }
}
