import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getServiceRoleClient, requireAdminRequest } from '@/lib/serverAuth';
import { enforceRateLimit } from '@/lib/rateLimit';
import { structuredLog, captureException } from '@/lib/debug';
import { PocAccountError, provisionPocAccount } from '@/lib/pocAccount';
import { validationMessage } from '@/lib/validationMessage';

export const dynamic = 'force-dynamic';

const ADMIN_POC_HANDOVER_RATE_LIMIT = {
    windowSeconds: 60,
    maxRequests: 20,
    prefix: 'admin-poc-handover',
} as const;

const idSchema = z.string().uuid();

const handoverSchema = z.object({
    newPocName: z.string().trim().min(2, 'Name must be at least 2 characters').max(100),
    newPocEmail: z.string().trim().email('Enter a valid email address for the new contact').max(254),
    requesterEmail: z.string().trim().email('Invalid requester email address').max(254),
    verificationMethod: z
        .string()
        .trim()
        .min(5, 'Please specify the verification method used to confirm identity')
        .max(500),
    notes: z.string().trim().max(1000).optional(),
});

/**
 * First-class POC Handover procedure for institutional turnover.
 *
 * Implements:
 * 1. Verification record & defense (identity-verification step audit).
 * 2. Deactivation of previous POC account (preserves audit trail, never deleted).
 * 3. Association of institution with new POC.
 * 4. Automatic generation of fresh single-use invite/recovery link for the new POC.
 * 5. Full audit logging with actor admin ID, requester, previous POC, and new POC.
 */
export async function POST(
    request: NextRequest,
    context: { params: Promise<{ id: string }> },
) {
    const requestId = request.headers.get('x-request-id') || 'unknown';

    try {
        const rateLimitResponse = await enforceRateLimit(request, ADMIN_POC_HANDOVER_RATE_LIMIT);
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
        const parsedBody = handoverSchema.safeParse(body);

        if (!parsedBody.success) {
            return NextResponse.json(
                {
                    success: false,
                    error: validationMessage(parsedBody.error),
                    details: parsedBody.error.flatten(),
                },
                { status: 400 },
            );
        }

        const { newPocName, requesterEmail, verificationMethod, notes } = parsedBody.data;
        const newPocEmail = parsedBody.data.newPocEmail.toLowerCase();

        const supabase = getServiceRoleClient();

        // 1. Fetch target institution
        const { data: institution, error: institutionError } = await supabase
            .from('institutions')
            .select('id, name, email, invite_accepted_at')
            .eq('id', parsedId.data)
            .maybeSingle();

        if (institutionError) {
            structuredLog('ERROR', 'Failed to fetch institution for POC handover', requestId, {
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

        const oldPocEmail = institution.email;
        if (newPocEmail === oldPocEmail?.toLowerCase()) {
            return NextResponse.json(
                { success: false, error: 'This person is already the point of contact.' },
                { status: 409 },
            );
        }

        // 2. Everyone who holds, was invited to, or has lost the owner role. An
        //    invitation that is still open would let the outgoing contact in later.
        const { data: ownerRows, error: ownersError } = await supabase
            .from('institution_users')
            .select('auth_user_id, status')
            .eq('institution_id', institution.id)
            .in('role', ['owner', 'poc'])
            .order('created_at', { ascending: true });

        // Fail closed: this lookup is the only record of who the outgoing POC
        // is. Treating an error as "no owner" would hand over the institution
        // while the old POC kept access.
        if (ownersError) {
            structuredLog('ERROR', 'Failed to look up the current POC membership', requestId, {
                error: ownersError,
                institutionId: institution.id,
            });
            return NextResponse.json(
                { success: false, error: 'Failed to look up the current contact' },
                { status: 500 },
            );
        }

        const owners = (ownerRows ?? []) as Array<{ auth_user_id: string; status: string }>;
        const ownerIds = owners.map((owner) => owner.auth_user_id).filter(Boolean);
        const { data: ownerProfiles, error: ownerProfilesError } = ownerIds.length
            ? await supabase.from('profiles').select('id, email').in('id', ownerIds)
            : { data: [], error: null };
        if (ownerProfilesError) throw ownerProfilesError;

        // The outgoing POC is the owner whose email the institution carries,
        // even if an earlier attempt already removed them. Other owners are
        // colleagues and keep their access.
        const oldAuthUserId =
            ownerProfiles?.find((profile) => profile.email?.toLowerCase() === oldPocEmail?.toLowerCase())?.id ??
            owners.find((owner) => owner.status === 'active')?.auth_user_id ??
            owners.find((owner) => owner.status === 'invited')?.auth_user_id ??
            null;

        // 3. The new POC's account first, so an email that cannot be used
        //    changes nothing.
        const newAuthUserId = await provisionPocAccount(
            supabase,
            { email: newPocEmail, name: newPocName, institutionId: institution.id },
            requestId,
        );

        // 4. Deactivate the old POC (never delete). The membership is what
        //    grants access, so it must not fail silently.
        if (oldAuthUserId && oldAuthUserId !== newAuthUserId) {
            const { error: deactivateMembershipError } = await supabase
                .from('institution_users')
                .update({ status: 'deactivated' })
                .eq('institution_id', institution.id)
                .eq('auth_user_id', oldAuthUserId);

            if (deactivateMembershipError) {
                structuredLog('ERROR', 'Failed to deactivate the old POC membership', requestId, {
                    error: deactivateMembershipError,
                    institutionId: institution.id,
                    oldAuthUserId,
                });
                return NextResponse.json(
                    { success: false, error: 'Failed to deactivate the current contact' },
                    { status: 500 },
                );
            }

            const { error: deactivateProfileError } = await supabase
                .from('profiles')
                .update({
                    is_active: false,
                    deactivated_at: new Date().toISOString(),
                    deactivated_reason: `Replaced during POC handover to ${newPocEmail} on ${new Date().toISOString()}`,
                })
                .eq('id', oldAuthUserId);

            if (deactivateProfileError) {
                structuredLog('WARN', 'Failed to update old POC profile deactivation state', requestId, {
                    error: deactivateProfileError,
                    oldAuthUserId,
                });
            }
        }

        // 5. Give the new POC access.
        const { error: membershipError } = await supabase.from('institution_users').upsert(
            {
                institution_id: institution.id,
                auth_user_id: newAuthUserId,
                role: 'owner',
                status: 'active',
                accepted_at: new Date().toISOString(),
                invited_by: adminCheck.userId,
            },
            { onConflict: 'institution_id,auth_user_id' },
        );
        if (membershipError) throw membershipError;

        // 6. The institution's email last: it names the outgoing POC, so a retry
        //    after a failure above still finds the right person.
        const { error: institutionUpdateError } = await supabase
            .from('institutions')
            .update({
                email: newPocEmail,
                poc_name: newPocName,
                // The new contact is active at once, so nothing is left to accept.
                invite_accepted_at: institution.invite_accepted_at ?? new Date().toISOString(),
            })
            .eq('id', institution.id);

        if (institutionUpdateError) {
            structuredLog('ERROR', 'Failed to update institution email for POC handover', requestId, {
                error: institutionUpdateError,
                institutionId: institution.id,
            });
            return NextResponse.json(
                { success: false, error: 'Failed to update the institution contact' },
                { status: 500 },
            );
        }

        // 7. Generate direct recovery / access link for the new POC
        const origin = request.nextUrl.origin || 'http://localhost:3000';
        const redirectTo = `${origin}/auth/reset-password?next=/dashboard`;

        const { data: linkData, error: linkError } = await supabase.auth.admin.generateLink({
            type: 'recovery',
            email: newPocEmail,
            options: {
                redirectTo,
            },
        });

        const actionLink = linkData?.properties?.action_link || null;

        if (linkError) {
            structuredLog('WARN', 'Could not generate recovery link for new POC', requestId, {
                error: linkError,
                newPocEmail,
            });
        }

        // 8. Record audit log
        const { error: auditError } = await supabase.from('admin_audit_logs').insert({
            action: 'poc_handover',
            actor_admin_id: adminCheck.userId,
            target_institution_id: institution.id,
            requester_email: requesterEmail,
            previous_poc_email: oldPocEmail,
            previous_poc_id: oldAuthUserId,
            new_poc_email: newPocEmail,
            new_poc_id: newAuthUserId,
            details: {
                newPocName,
                verificationMethod,
                notes: notes || null,
                actionLinkGenerated: Boolean(actionLink),
                oldAccountDeactivated: Boolean(oldAuthUserId),
            },
        });

        if (auditError) {
            structuredLog('WARN', 'Failed to record audit log for POC handover', requestId, {
                error: auditError,
            });
        }

        structuredLog('INFO', 'Completed POC handover successfully', requestId, {
            institutionId: institution.id,
            previousPoc: oldPocEmail,
            newPoc: newPocEmail,
            adminId: adminCheck.userId,
            requesterEmail,
        });

        return NextResponse.json({
            success: true,
            message:
                'Handover complete. The previous contact no longer has access. Send the new contact the link below.',
            inviteLink: actionLink,
            institution: {
                id: institution.id,
                name: institution.name,
                email: newPocEmail,
            },
            previousPoc: {
                email: oldPocEmail,
                deactivated: Boolean(oldAuthUserId),
            },
        });
    } catch (error) {
        if (error instanceof PocAccountError) {
            return NextResponse.json({ success: false, error: error.message }, { status: error.status });
        }
        captureException(error, { context: 'adminPocHandover', requestId });
        return NextResponse.json(
            { success: false, error: 'Failed to change the contact' },
            { status: 500 },
        );
    }
}
