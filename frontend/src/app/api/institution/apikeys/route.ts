import { NextResponse, NextRequest } from 'next/server';
import { z } from 'zod';
import { getServiceRoleClient, requireInstitutionRequest } from '@/lib/serverAuth';
import { hashApiKey } from '@/lib/apiKey';
import { canWrite } from '@/lib/institutionMembership';
import { captureException } from '@/lib/debug';
import { enforceRateLimit } from '@/lib/rateLimit';
import { validationMessage } from '@/lib/validationMessage';
import { randomBytes } from 'crypto';

// Coarse per-IP guard against anonymous floods before auth runs.
const INSTITUTION_APIKEYS_IP_LIMIT = {
    windowSeconds: 60,
    maxRequests: 30,
    prefix: 'institution-apikeys-ip',
} as const;

// Each key is a long-lived credential; keep creation tightly bounded per
// institution so a compromised or careless account cannot mint an unbounded
// number of them.
const INSTITUTION_APIKEYS_CREATE_QUOTA = {
    windowSeconds: 60,
    maxRequests: 10,
    prefix: 'institution-apikeys-user',
} as const;

const createSchema = z.object({
    name: z.string().trim().min(1, 'Name is required').max(100, 'Name must be 100 characters or fewer'),
});
const revokeSchema = z.object({ id: z.string().uuid() });

/** The caller's institution, or the refusal to send back. Viewers may look but not change keys. */
async function authorize(request: NextRequest, { write }: { write: boolean }) {
    const fail = (error: string, status: number) => ({
        ok: false as const,
        response: NextResponse.json({ success: false, error }, { status }),
    });

    const limited = await enforceRateLimit(request, INSTITUTION_APIKEYS_IP_LIMIT);
    if (limited) return { ok: false as const, response: limited };

    const auth = await requireInstitutionRequest(request);
    if (!auth.ok) return fail(auth.error, auth.status);
    if (!auth.institutionId) return fail('Institution not found', 404);

    const canManage = auth.memberRole !== null && canWrite(auth.memberRole);
    if (write && !canManage) return fail('Your role does not permit managing API keys', 403);

    return { ok: true as const, institutionId: auth.institutionId, canManage };
}

function generateRandomKey() {
    return 'sk_acredia_' + randomBytes(24).toString('base64url');
}

export async function GET(request: NextRequest) {
    try {
        const auth = await authorize(request, { write: false });
        if (!auth.ok) return auth.response;

        const supabase = getServiceRoleClient();
        const { data: apiKeys, error } = await supabase
            .from('api_keys')
            .select('id, key_prefix, name, revoked, created_at')
            .eq('institution_id', auth.institutionId)
            .order('created_at', { ascending: false });

        if (error) {
            throw error;
        }

        return NextResponse.json({ success: true, apiKeys, canManage: auth.canManage });
    } catch (err) {
        captureException(err, { context: 'GET /api/institution/apikeys' });
        return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 });
    }
}

export async function POST(request: NextRequest) {
    try {
        const auth = await authorize(request, { write: true });
        if (!auth.ok) return auth.response;

        const quotaRateLimitResponse = await enforceRateLimit(request, {
            ...INSTITUTION_APIKEYS_CREATE_QUOTA,
            identifier: auth.institutionId,
        });
        if (quotaRateLimitResponse) return quotaRateLimitResponse;

        const parsed = createSchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: validationMessage(parsed.error) },
                { status: 400 },
            );
        }
        const { name } = parsed.data;

        const supabase = getServiceRoleClient();
        const cleartextKey = generateRandomKey();
        const keyHash = await hashApiKey(cleartextKey);
        const keyPrefix = cleartextKey.substring(0, 15) + '...';

        const { data: newKey, error } = await supabase
            .from('api_keys')
            .insert({
                institution_id: auth.institutionId,
                name,
                key_prefix: keyPrefix,
                key_hash: keyHash,
            })
            .select('id, key_prefix, name, revoked, created_at')
            .single();

        if (error) {
            throw error;
        }

        return NextResponse.json({
            success: true,
            apiKey: newKey,
            cleartextKey, // Only returned once
        });
    } catch (err) {
        captureException(err, { context: 'POST /api/institution/apikeys' });
        return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 });
    }
}

export async function DELETE(request: NextRequest) {
    try {
        const auth = await authorize(request, { write: true });
        if (!auth.ok) return auth.response;

        const parsed = revokeSchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) {
            return NextResponse.json({ success: false, error: 'Invalid API key id' }, { status: 400 });
        }

        const supabase = getServiceRoleClient();
        const { error } = await supabase
            .from('api_keys')
            .update({ revoked: true })
            .eq('id', parsed.data.id)
            .eq('institution_id', auth.institutionId);

        if (error) {
            throw error;
        }

        return NextResponse.json({ success: true });
    } catch (err) {
        captureException(err, { context: 'DELETE /api/institution/apikeys' });
        return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 });
    }
}
