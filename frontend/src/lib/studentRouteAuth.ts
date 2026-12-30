import { NextRequest, NextResponse } from 'next/server';
import { getServiceRoleClient, requireAuthenticatedRequest } from './serverAuth';

/** Allows only a signed-in person who is a student of some institution. */
export async function requireStudent(
    request: NextRequest,
): Promise<{ ok: true; userId: string; email: string } | { ok: false; response: NextResponse }> {
    const refuse = (error: string, status: number) => ({
        ok: false as const,
        response: NextResponse.json({ success: false, error }, { status }),
    });

    const auth = await requireAuthenticatedRequest(request);
    if (!auth.ok) return refuse(auth.error, auth.status);

    const { data, error } = await getServiceRoleClient()
        .from('students')
        .select('id')
        .eq('auth_user_id', auth.userId)
        .limit(1);
    if (error) throw error;
    if (!data?.length) return refuse('Student access required', 403);

    return { ok: true, userId: auth.userId, email: auth.user.email ?? '' };
}
