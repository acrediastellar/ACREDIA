import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getServiceRoleClient, requireAdminRequest } from '@/lib/serverAuth';
import { enforceRateLimit } from '@/lib/rateLimit';
import { structuredLog, captureException } from '@/lib/debug';
import type { ContinuityAssessment } from '@/lib/institutionContinuity';
import { listInstitutionTeam, type InstitutionMemberView } from '@/lib/institutionMembers';
import { auditActorId, recordAdminAction } from '@/lib/adminAudit';
import { isAuthorizedIssuerOnChain } from '@/lib/contractReads';
import { validationMessage } from '@/lib/validationMessage';

export const dynamic = 'force-dynamic';

const ADMIN_INSTITUTION_RATE_LIMIT = {
    windowSeconds: 60,
    maxRequests: 60,
    prefix: 'admin-institution',
} as const;

const idSchema = z.string().uuid();

const CREDENTIAL_PAGE_SIZE = 50;

/** The degree sits inside the credential's content; very old rows had it at the top. */
function readDegree(metadata: unknown): string | null {
    const record = metadata as { degree?: unknown; credentialData?: { degree?: unknown } } | null;
    const degree = record?.credentialData?.degree ?? record?.degree;
    return typeof degree === 'string' && degree ? degree : null;
}

const updateSchema = z.object({
    name: z.string().trim().min(2, 'Institution name must be at least 2 characters').max(200),
    country: z.string().trim().max(100),
    accreditationRef: z.string().trim().max(200),
    internalNotes: z.string().trim().max(2000),
});

/** Corrects an institution's details. Email and wallet have their own procedures. */
export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
    const requestId = request.headers.get('x-request-id') || 'unknown';
    const fail = (error: string, status: number) =>
        NextResponse.json({ success: false, error }, { status });

    try {
        const limited = await enforceRateLimit(request, ADMIN_INSTITUTION_RATE_LIMIT);
        if (limited) return limited;

        const admin = await requireAdminRequest(request);
        if (!admin.ok) return fail(admin.error, admin.status);

        const id = idSchema.safeParse((await context.params).id);
        if (!id.success) return fail('Invalid institution id', 400);

        const parsed = updateSchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return fail(validationMessage(parsed.error), 400);

        const supabase = getServiceRoleClient();
        const { data: before, error } = await supabase
            .from('institutions')
            .select('name, country, accreditation_ref, internal_notes')
            .eq('id', id.data)
            .maybeSingle();
        if (error) throw error;
        if (!before) return fail('Institution not found', 404);

        const after = {
            name: parsed.data.name,
            country: parsed.data.country || null,
            accreditation_ref: parsed.data.accreditationRef || null,
            internal_notes: parsed.data.internalNotes || null,
        };
        const changed = (Object.keys(after) as (keyof typeof after)[]).filter(
            (key) => (before[key] ?? null) !== after[key],
        );
        if (changed.length === 0) return NextResponse.json({ success: true, changed });

        const { error: updateError } = await supabase
            .from('institutions')
            .update(after)
            .eq('id', id.data);
        if (updateError) throw updateError;

        await recordAdminAction(
            supabase,
            {
                action: 'update_institution',
                actorId: admin.userId,
                institutionId: id.data,
                details: {
                    changes: Object.fromEntries(
                        changed.map((key) => [key, { from: before[key] ?? null, to: after[key] }]),
                    ),
                },
            },
            requestId,
        );
        return NextResponse.json({ success: true, changed });
    } catch (error) {
        captureException(error, { requestId, context: 'PATCH /api/admin/institutions/[id]' });
        return fail('Failed to update the institution', 500);
    }
}

/**
 * Returns one institution plus its most recent credentials, for the admin
 * institution detail page.
 */
export async function GET(
    request: NextRequest,
    context: { params: Promise<{ id: string }> },
) {
    const requestId = request.headers.get('x-request-id') || 'unknown';

    try {
        const rateLimitResponse = await enforceRateLimit(request, ADMIN_INSTITUTION_RATE_LIMIT);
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

        const supabase = getServiceRoleClient();

        const { data: institution, error: institutionError } = await supabase
            .from('institutions')
            .select(
                'id, name, email, poc_name, wallet_address, verified, status, authorization_tx_hash, created_at, country, accreditation_ref, internal_notes',
            )
            .eq('id', parsedId.data)
            .maybeSingle();

        if (institutionError) {
            structuredLog('ERROR', 'Error fetching institution', requestId, {
                error: institutionError,
            });
            return NextResponse.json(
                { success: false, error: 'Failed to load institution' },
                { status: 500 },
            );
        }

        if (!institution) {
            return NextResponse.json(
                { success: false, error: 'Institution not found' },
                { status: 404 },
            );
        }

        // Fetch POC profile via the owner membership row (Issue #308: auth_user_id column dropped).
        let pocProfile: {
            id: string;
            fullName: string | null;
            email: string | null;
            isActive: boolean;
            status: 'active' | 'invited';
            deactivatedAt: string | null;
            deactivatedReason: string | null;
        } | null = null;

        const { data: ownerMembership } = await supabase
            .from('institution_users')
            .select('auth_user_id, status')
            .eq('institution_id', parsedId.data)
            // An active contact first; until one accepts, the invited one.
            .in('status', ['active', 'invited'])
            .in('role', ['owner', 'poc'])
            .order('status', { ascending: true })
            .order('created_at', { ascending: true })
            .limit(1)
            .maybeSingle();

        const pocUserId = ownerMembership?.auth_user_id ?? null;

        if (pocUserId) {
            const { data: profile } = await supabase
                .from('profiles')
                .select('id, full_name, email, is_active, deactivated_at, deactivated_reason')
                .eq('id', pocUserId)
                .maybeSingle();

            if (profile) {
                pocProfile = {
                    id: profile.id,
                    fullName: profile.full_name ?? institution.poc_name ?? null,
                    email: profile.email ?? institution.email,
                    isActive: profile.is_active !== false,
                    status: ownerMembership?.status === 'invited' ? 'invited' : 'active',
                    deactivatedAt: profile.deactivated_at ?? null,
                    deactivatedReason: profile.deactivated_reason ?? null,
                };
            }
        }

        // Fetch admin audit logs for this institution
        const { data: auditLogs, error: auditLogsError } = await supabase
            .from('admin_audit_logs')
            .select(
                'id, action, actor_admin_id, requester_email, previous_poc_email, new_poc_email, details, created_at',
            )
            .eq('target_institution_id', parsedId.data)
            .order('created_at', { ascending: false })
            .limit(20);

        if (auditLogsError) {
            structuredLog('WARN', 'Error fetching audit logs for institution', requestId, {
                error: auditLogsError,
            });
        }

        const { data: credentials, error: credentialsError } = await supabase
            .from('credentials')
            .select('id, token_id, student_wallet_address, issued_at, revoked, revoked_at, metadata')
            .eq('institution_id', parsedId.data)
            .order('issued_at', { ascending: false })
            .limit(CREDENTIAL_PAGE_SIZE);

        if (credentialsError) {
            structuredLog('ERROR', 'Error fetching institution credentials', requestId, {
                error: credentialsError,
            });
        }

        const rows = credentials ?? [];

        const countCredentials = () =>
            supabase
                .from('credentials')
                .select('id', { count: 'exact', head: true })
                .eq('institution_id', parsedId.data);
        const [totalCount, activeCount, authorizedOnChain] = await Promise.all([
            countCredentials(),
            countCredentials().eq('revoked', false),
            // null: the network could not be asked. The page says so rather than guessing.
            institution.wallet_address
                ? isAuthorizedIssuerOnChain(institution.wallet_address).catch((chainError) => {
                      structuredLog('WARN', 'Could not read issuer authorization', requestId, {
                          error: chainError,
                      });
                      return null;
                  })
                : false,
        ]);

        const actorIds = [...new Set((auditLogs ?? []).map(auditActorId).filter((id) => id !== null))];
        const { data: actors } = actorIds.length
            ? await supabase.from('profiles').select('id, email').in('id', actorIds)
            : { data: [] };
        const actorEmails = new Map((actors ?? []).map((actor) => [actor.id, actor.email]));

        // The team behind the institution, so an admin handling a recovery
        // request can see who else could act (Issue #307). Degrades to an
        // empty team rather than failing the page.
        let team: { members: InstitutionMemberView[]; continuity: ContinuityAssessment } | Record<string, never> = {};
        try {
            team = await listInstitutionTeam(supabase, parsedId.data, null);
        } catch (teamError) {
            structuredLog('WARN', 'Error fetching institution team', requestId, { error: teamError });
        }

        return NextResponse.json({
            success: true,
            institution: {
                id: institution.id,
                name: institution.name,
                email: institution.email,
                walletAddress: institution.wallet_address ?? null,
                verified: Boolean(institution.verified),
                status: institution.status ?? 'pending',
                authorizationTxHash: institution.authorization_tx_hash ?? null,
                createdAt: institution.created_at ?? null,
                country: institution.country ?? null,
                accreditationRef: institution.accreditation_ref ?? null,
                internalNotes: institution.internal_notes ?? null,
                authorizedOnChain,
                credentialCount: totalCount.count ?? rows.length,
                activeCredentialCount:
                    activeCount.count ?? rows.filter((row) => !row.revoked).length,
                poc: pocProfile,
                ...team,
            },
            auditLogs: (auditLogs ?? []).map((log) => ({
                id: log.id,
                action: log.action,
                actorAdminId: log.actor_admin_id ?? null,
                actorEmail: actorEmails.get(auditActorId(log)) ?? null,
                requesterEmail: log.requester_email ?? null,
                previousPocEmail: log.previous_poc_email ?? null,
                newPocEmail: log.new_poc_email ?? null,
                details: log.details ?? {},
                createdAt: log.created_at ?? null,
            })),
            credentials: rows.map((row) => ({
                id: row.id,
                tokenId: row.token_id,
                studentWalletAddress: row.student_wallet_address ?? null,
                issuedAt: row.issued_at ?? null,
                revoked: Boolean(row.revoked),
                revokedAt: row.revoked_at ?? null,
                degree: readDegree(row.metadata),
            })),
        });
    } catch (error) {
        captureException(error, { context: 'adminInstitutionDetail' });
        return NextResponse.json(
            { success: false, error: 'Failed to load institution' },
            { status: 500 },
        );
    }
}
