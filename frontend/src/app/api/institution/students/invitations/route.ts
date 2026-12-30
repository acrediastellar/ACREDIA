import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { captureException } from '@/lib/debug';
import { canWrite } from '@/lib/institutionMembership';
import { inviteRedirect, requireInstitutionMemberRequest } from '@/lib/memberRouteAuth';
import { enforceRateLimit } from '@/lib/rateLimit';
import { INVITABLE_STUDENT_COLUMNS, inviteStudent, StudentAccountError } from '@/lib/studentAccount';

export const dynamic = 'force-dynamic';

const BULK_INVITE_RATE_LIMIT = {
    windowSeconds: 60,
    maxRequests: 60,
    prefix: 'institution-student-invitations',
} as const;

/** Small enough to finish well inside a serverless request. */
const BATCH_SIZE = 10;

const requestSchema = z.object({ after: z.string().uuid().optional() });

/**
 * Emails the next few students who have never been invited.
 *
 * The caller repeats the request with the returned `next` until it is null, so
 * a large class does not depend on one long request. `next` also steps over a
 * student who cannot be invited, who would otherwise be tried forever.
 */
export async function POST(request: NextRequest) {
    const requestId = request.headers.get('x-request-id') || 'unknown';

    try {
        const rateLimitResponse = await enforceRateLimit(request, BULK_INVITE_RATE_LIMIT);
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

        const parsed = requestSchema.safeParse(await request.json().catch(() => ({})));
        if (!parsed.success) {
            return NextResponse.json({ success: false, error: 'Invalid request' }, { status: 400 });
        }

        let query = auth.client
            .from('students')
            .select(INVITABLE_STUDENT_COLUMNS)
            .eq('institution_id', auth.institutionId)
            .eq('status', 'invited')
            .is('invited_at', null);
        if (parsed.data.after) query = query.gt('id', parsed.data.after);
        const { data: students, error } = await query
            .order('id', { ascending: true })
            .limit(BATCH_SIZE);
        if (error) throw error;

        const failed: Array<{ email: string; error: string }> = [];
        let invited = 0;

        for (const student of students ?? []) {
            try {
                await inviteStudent(auth.client, {
                    student,
                    institutionId: auth.institutionId,
                    actorId: auth.userId,
                    redirectTo: inviteRedirect(request),
                });
                invited += 1;
            } catch (inviteError) {
                if (!(inviteError instanceof StudentAccountError)) throw inviteError;
                if (inviteError.rateLimited) {
                    return NextResponse.json({
                        success: true,
                        invited,
                        failed,
                        next: null,
                        stopped: inviteError.message,
                    });
                }
                failed.push({ email: student.email, error: inviteError.message });
            }
        }

        return NextResponse.json({
            success: true,
            invited,
            failed,
            next: students?.length === BATCH_SIZE ? students[BATCH_SIZE - 1].id : null,
        });
    } catch (error) {
        captureException(error, { context: 'institutionStudentInvitations', requestId });
        return NextResponse.json(
            { success: false, error: 'Failed to send the invitations' },
            { status: 500 },
        );
    }
}
