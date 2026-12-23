import { NextRequest, NextResponse } from 'next/server';
import { generateAccountSetupLink, SETUP_LINK_VALID_HOURS } from '@/lib/accountSetupLink';
import { z } from 'zod';
import { getServiceRoleClient, requireAdminRequest } from '@/lib/serverAuth';
import { enforceRateLimit } from '@/lib/rateLimit';
import { structuredLog, captureException } from '@/lib/debug';

export const dynamic = 'force-dynamic';

const ADMIN_RECOVERY_LINK_RATE_LIMIT = {
    windowSeconds: 60,
    maxRequests: 30,
    prefix: 'admin-recovery-link',
} as const;

const idSchema = z.string().uuid();

/** Matches the invite lifetime used when an institution is first provisioned. */
const INVITE_TTL_DAYS = 7;

const requestSchema = z.object({
    type: z.enum(['recovery', 'invite']).default('recovery'),
    reason: z.string().max(500).optional(),
    requesterEmail: z.string().email().optional(),
});

/**
 * Generates a direct single-use, expiring recovery (password-reset) or invite link
 * for an institution's POC.
 *
 * This provides an admin fallback when email deliverability is delayed, filtered into spam,
 * or when the Supabase mail quota is throttled.
 *
 * Generating a new recovery link in Supabase updates the user's recovery token hash,
 * automatically invalidating any previously issued recovery links.
 */
export async function POST(
    request: NextRequest,
    context: { params: Promise<{ id: string }> },
) {
    const requestId = request.headers.get('x-request-id') || 'unknown';

    try {
        const rateLimitResponse = await enforceRateLimit(request, ADMIN_RECOVERY_LINK_RATE_LIMIT);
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

        const { id } = await context.params;
        const parsedId = idSchema.safeParse(id);

        if (!parsedId.success) {
            return NextResponse.json(
                { success: false, error: 'Invalid institution id' },
                { status: 400 },
            );
        }

        const body = await request.json().catch(() => ({}));
        const parsedBody = requestSchema.safeParse(body);

        if (!parsedBody.success) {
            return NextResponse.json(
                {
                    success: false,
                    error: 'Invalid request parameters',
                    details: parsedBody.error.flatten(),
                },
                { status: 400 },
            );
        }

        const supabase = getServiceRoleClient();

        // 1. Fetch institution
        const { data: institution, error: institutionError } = await supabase
            .from('institutions')
            .select('id, name, email, invited_at')
            .eq('id', parsedId.data)
            .maybeSingle();

        if (institutionError) {
            structuredLog('ERROR', 'Failed to fetch institution for recovery link', requestId, {
                error: institutionError,
                institutionId: parsedId.data,
            });
            return NextResponse.json(
                { success: false, error: 'Failed to find institution' },
                { status: 500 },
            );
        }

        if (!institution) {
            return NextResponse.json(
                { success: false, error: 'Institution not found' },
                { status: 404 },
            );
        }

        if (!institution.email) {
            return NextResponse.json(
                { success: false, error: 'Institution does not have a registered email' },
                { status: 400 },
            );
        }

        // 2. Determine redirect destination
        const origin = request.nextUrl.origin || 'http://localhost:3000';
        const linkType = parsedBody.data.type;

        // An invite lands on the acceptance page (POC sets a first password);
        // a recovery link lands on the ordinary reset flow.
        const redirectTo =
            linkType === 'invite'
                ? `${origin}/auth/accept-invite?next=/dashboard`
                : `${origin}/auth/reset-password?next=/dashboard`;

        // Acceptance is checked per membership (Issue #307), so an invitation
        // needs a pending owner. Checked before the link is made: generating
        // one invalidates whatever link the contact already holds.
        let pocMemberUserId: string | null = null;
        if (linkType === 'invite') {
            const { data: ownerMembership, error: ownerMembershipError } = await supabase
                .from('institution_users')
                .select('auth_user_id')
                .eq('institution_id', institution.id)
                .in('role', ['owner', 'poc'])
                .eq('status', 'invited')
                .order('created_at', { ascending: true })
                .limit(1)
                .maybeSingle();

            if (ownerMembershipError) {
                structuredLog('ERROR', 'Failed to look up the pending POC membership', requestId, {
                    error: ownerMembershipError,
                    institutionId: institution.id,
                });
                return NextResponse.json(
                    { success: false, error: 'Failed to refresh the invitation window' },
                    { status: 500 },
                );
            }

            pocMemberUserId = ownerMembership?.auth_user_id ?? null;
            if (!pocMemberUserId) {
                return NextResponse.json(
                    {
                        success: false,
                        error: 'This contact has already accepted the invitation. Generate a password reset link instead.',
                    },
                    { status: 409 },
                );
            }
        }

        // 3. Generate single-use link via Supabase Auth Admin API
        const { data: linkData, error: linkError } = await generateAccountSetupLink(
            supabase,
            institution.email,
            redirectTo,
        );

        if (linkError || !linkData?.properties?.action_link) {
            structuredLog('ERROR', 'Supabase link generation failed', requestId, {
                error: linkError,
                email: institution.email,
                type: linkType,
            });
            return NextResponse.json(
                {
                    success: false,
                    error:
                        linkError?.message ||
                        'Failed to generate recovery link. Ensure the user exists in authentication.',
                },
                { status: 500 },
            );
        }

        const actionLink = linkData.properties.action_link;

        // 4. Advance the invite window. Supabase already invalidated the prior
        //    token when it generated this one, so the stored expiry must follow
        //    the new link rather than the superseded one.
        const isRegeneration = linkType === 'invite' && Boolean(institution.invited_at);
        let inviteExpiresAt: string | null = null;

        if (linkType === 'invite') {
            const invitedAt = new Date();
            inviteExpiresAt = new Date(
                invitedAt.getTime() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000,
            ).toISOString();

            if (pocMemberUserId) {
                // Only while the invitation is open: resetting it for a contact
                // who has accepted would show the institution as not onboarded.
                const { error: inviteUpdateError } = await supabase
                    .from('institutions')
                    .update({
                        invited_at: invitedAt.toISOString(),
                        invite_expires_at: inviteExpiresAt,
                        invite_accepted_at: null,
                    })
                    .eq('id', institution.id);

                if (inviteUpdateError) {
                    structuredLog('WARN', 'Failed to record the new invite window', requestId, {
                        error: inviteUpdateError,
                        institutionId: institution.id,
                    });
                }

                const { error: membershipUpdateError } = await supabase
                    .from('institution_users')
                    .update({
                        invited_at: invitedAt.toISOString(),
                        invite_expires_at: inviteExpiresAt,
                    })
                    .eq('institution_id', institution.id)
                    .eq('auth_user_id', pocMemberUserId)
                    .eq('status', 'invited');

                if (membershipUpdateError) {
                    structuredLog('WARN', 'Failed to extend the POC membership invite', requestId, {
                        error: membershipUpdateError,
                        institutionId: institution.id,
                    });
                }
            }
        }

        // 5. Record audit log
        const auditAction = isRegeneration
            ? 'regenerate_invite_link'
            : linkType === 'invite'
              ? 'generate_invite_link'
              : 'generate_recovery_link';

        const { error: auditError } = await supabase.from('admin_audit_logs').insert({
            action: auditAction,
            actor_admin_id: adminCheck.userId,
            target_institution_id: institution.id,
            requester_email: parsedBody.data.requesterEmail || null,
            new_poc_email: institution.email,
            details: {
                reason: parsedBody.data.reason || 'Admin fallback link generation',
                linkType,
                singleUse: true,
                regenerated: isRegeneration,
                expiresInHours: SETUP_LINK_VALID_HOURS,
                inviteExpiresAt,
            },
        });

        if (auditError) {
            structuredLog('WARN', 'Failed to write admin audit log for link generation', requestId, {
                error: auditError,
            });
        }

        structuredLog('INFO', 'Generated recovery link for institution POC', requestId, {
            institutionId: institution.id,
            email: institution.email,
            linkType,
            adminId: adminCheck.userId,
        });

        return NextResponse.json({
            success: true,
            link: actionLink,
            type: linkType,
            email: institution.email,
            expiresInHours: SETUP_LINK_VALID_HOURS,
            inviteExpiresAt,
            message: `Single-use ${linkType} link generated. Any previously generated link has been invalidated.`,
        });
    } catch (error) {
        captureException(error, { context: 'adminRecoveryLink', requestId });
        return NextResponse.json(
            { success: false, error: 'Failed to generate link' },
            { status: 500 },
        );
    }
}
