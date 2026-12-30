import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { captureException } from '@/lib/debug';
import { canWrite } from '@/lib/institutionMembership';
import { STUDENT_COLUMNS, toStudent } from '@/lib/institutionStudent';
import { enforceRateLimit } from '@/lib/rateLimit';
import { selectIn } from '@/lib/selectIn';
import { getServiceRoleClient, requireInstitutionRequest } from '@/lib/serverAuth';
import { findWalletsByAccount } from '@/lib/studentWalletLink';
import { MAX_LOOKUP_ROWS, type StudentLookupResult } from '@/lib/studentLookup';

export const dynamic = 'force-dynamic';

const RATE_LIMIT = { windowSeconds: 60, maxRequests: 30, prefix: 'institution-students-lookup' } as const;

const requestSchema = z.object({
    students: z
        .array(
            z.object({
                email: z.string().trim().toLowerCase().max(254).optional(),
                studentRef: z.string().trim().max(64).optional(),
            }),
        )
        .min(1)
        .max(MAX_LOOKUP_ROWS),
});

/**
 * Finds students on the caller's own list by email or student ID, for a CSV of
 * credentials. Answers in the order asked, with a reason for each one missing.
 */
export async function POST(request: NextRequest) {
    const requestId = request.headers.get('x-request-id') || 'unknown';
    try {
        const limited = await enforceRateLimit(request, RATE_LIMIT);
        if (limited) return limited;

        const auth = await requireInstitutionRequest(request);
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
        }
        const { institutionId, memberRole } = auth;
        if (!institutionId || !memberRole || !canWrite(memberRole)) {
            return NextResponse.json(
                { success: false, error: 'Your role does not permit issuing credentials' },
                { status: 403 },
            );
        }

        const parsed = requestSchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) {
            return NextResponse.json({ success: false, error: 'Invalid student list' }, { status: 400 });
        }
        const wanted = parsed.data.students;

        const supabase = getServiceRoleClient();
        const find = (column: 'email' | 'student_ref', values: Array<string | undefined>) =>
            selectIn<Record<string, unknown>>(
                values.filter((value): value is string => Boolean(value)),
                (chunk) =>
                    supabase
                        .from('students')
                        .select(STUDENT_COLUMNS)
                        .eq('institution_id', institutionId)
                        .in(column, chunk),
            );
        const [byEmailRows, byRefRows] = await Promise.all([
            find('email', wanted.map((item) => item.email)),
            find('student_ref', wanted.map((item) => item.studentRef)),
        ]);
        const wallets = await findWalletsByAccount(
            supabase,
            [...byEmailRows, ...byRefRows].map((row) => row.auth_user_id as string | null),
        );
        const byEmail = new Map(byEmailRows.map((row) => [String(row.email).toLowerCase(), row]));
        const byRef = new Map(byRefRows.map((row) => [row.student_ref as string, row]));

        const results = wanted.map(({ email, studentRef }): StudentLookupResult => {
            if (!email && !studentRef) return { error: 'Enter the student’s email or student ID.' };

            const emailMatch = email ? byEmail.get(email) : undefined;
            const refMatch = studentRef ? byRef.get(studentRef) : undefined;
            if ((email && !emailMatch) || (studentRef && !refMatch)) {
                const missing = email && !emailMatch ? `email ${email}` : `student ID ${studentRef}`;
                return { error: `No student on your list has the ${missing}. Add them under Students first.` };
            }
            if (emailMatch && refMatch && emailMatch.id !== refMatch.id) {
                return { error: 'The email and the student ID belong to two different students.' };
            }

            const row = (emailMatch ?? refMatch)!;
            if (row.status === 'deactivated') {
                return { error: `${row.name} is deactivated. Reactivate them under Students first.` };
            }
            return { student: toStudent(row, wallets) };
        });

        return NextResponse.json({ success: true, results });
    } catch (error) {
        captureException(error, { requestId, context: 'POST /api/institution/students/lookup' });
        return NextResponse.json({ success: false, error: 'Failed to look up students' }, { status: 500 });
    }
}
