import { NextRequest, NextResponse } from 'next/server';
import { getServiceRoleClient, requireAuthenticatedRequest } from '@/lib/serverAuth';
import { getSiteUrl } from '@/lib/siteUrl';
import { captureException } from '@/lib/debug';
import { enqueueEmail, sendQueuedEmailsSoon, type EmailJobPayload } from '@/lib/emailQueue';
import { runtimeConfig } from '@/lib/runtimeConfig';
import { enforceRateLimit } from '@/lib/rateLimit';
import { canWrite, resolveInstitutionForUser } from '@/lib/institutionMembership';
import { shareUrl } from '@/lib/sharedCredential';

// Coarse per-IP guard against anonymous floods before auth runs.
const NOTIFICATIONS_TRIGGER_IP_LIMIT = {
    windowSeconds: 60,
    maxRequests: 30,
    prefix: 'notifications-trigger-ip',
} as const;

// Each call queues a send_email job; keep this bounded per-account so a
// compromised or careless institution cannot mail-bomb its students and
// exhaust the shared SMTP quota for every tenant.
const NOTIFICATIONS_TRIGGER_USER_QUOTA = {
    windowSeconds: 60,
    maxRequests: 20,
    prefix: 'notifications-trigger-user',
} as const;

export async function POST(request: NextRequest) {
    try {
        const ipRateLimitResponse = await enforceRateLimit(request, NOTIFICATIONS_TRIGGER_IP_LIMIT);
        if (ipRateLimitResponse) return ipRateLimitResponse;

        const authCheck = await requireAuthenticatedRequest(request);
        if (!authCheck.ok) {
            return NextResponse.json({ success: false, error: authCheck.error }, { status: authCheck.status });
        }

        const userRateLimitResponse = await enforceRateLimit(request, {
            ...NOTIFICATIONS_TRIGGER_USER_QUOTA,
            identifier: authCheck.userId,
        });
        if (userRateLimitResponse) return userRateLimitResponse;

        const body = await request.json();
        const { type, tokenId } = body;

        if (!['issued', 'revoked'].includes(type) || !tokenId) {
            return NextResponse.json({ success: false, error: 'Invalid payload' }, { status: 400 });
        }

        const supabase = getServiceRoleClient();

        // Verify institution membership and credential
        const membership = await resolveInstitutionForUser(supabase, authCheck.userId);

        if (!membership) {
            return NextResponse.json({ success: false, error: 'Institution not found' }, { status: 404 });
        }

        // Issuance and revocation notifications follow a write action, so
        // read-only members may not send them.
        if (!canWrite(membership.role)) {
            return NextResponse.json(
                { success: false, error: 'Your role does not permit sending notifications' },
                { status: 403 },
            );
        }

        const { data: institution } = await supabase
            .from('institutions')
            .select('id, name')
            .eq('id', membership.institutionId)
            .single();

        if (!institution) {
            return NextResponse.json({ success: false, error: 'Institution not found' }, { status: 404 });
        }

        const { data: credential } = await supabase
            .from('credentials')
            .select('*, students(id, email, auth_user_id)')
            .eq('token_id', tokenId)
            .eq('institution_id', institution.id)
            .single();

        if (!credential) {
            return NextResponse.json({ success: false, error: 'Credential not found' }, { status: 404 });
        }

        const studentEmail = credential.students?.email || credential.metadata?.credentialData?.studentEmail;
        if (!studentEmail) {
            // Normal for a student who is not on a roster and has no
            // account: there is nobody to email, and nothing went wrong.
            return NextResponse.json({ success: true, sent: false, reason: 'no_student_email' });
        }

        const appUrl = getSiteUrl();
        // The email goes to the holder, so it links to their share page,
        // which they can pass on. `/verify/{id}` was a 404 (review §5.6 #5).
        const credentialUrl = credential.share_token
            ? shareUrl(appUrl, credential.share_token)
            : `${appUrl}/verify?token=${encodeURIComponent(tokenId)}`;
        const studentName = credential.metadata?.credentialData?.studentName || 'Student';

        const notice: EmailJobPayload = {
            to: studentEmail,
            subject: type === 'issued' ? 'New Credential Issued' : 'Credential Revoked',
            type,
            userId: credential.students?.auth_user_id || null, // pass user ID for preference checking
            payload: {
                studentName,
                institutionName: institution.name,
                credentialUrl,
            }
        };

        // One notice per credential and event, however often this is called.
        // The contract is part of the key because each one numbers from 1.
        const queued = await enqueueEmail(
            supabase,
            notice,
            `${type}:${runtimeConfig.contracts.CREDENTIAL_NFT}:${tokenId}`,
        );
        if (!queued.success) throw new Error(`Notice could not be queued: ${queued.error}`);
        sendQueuedEmailsSoon();

        return NextResponse.json({ success: true });
    } catch (error) {
        captureException(error, { context: 'POST /api/notifications/trigger' });
        return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 });
    }
}
