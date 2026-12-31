import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { enforceRateLimit } from '@/lib/rateLimit';
import { getServiceRoleClient, requireInstitutionRequest } from '@/lib/serverAuth';
import { canWrite } from '@/lib/institutionMembership';
import { captureException, structuredLog } from '@/lib/debug';
import { verifyIssuedCredentialsTransaction } from '@/lib/credentialConfirmation';
import { documentEvidenceId } from '@/lib/credentialDocuments';
import type { AcrediaVerifiableCredential } from '@/lib/verifiableCredential';

export const dynamic = 'force-dynamic';

const CONFIRM_IP_RATE_LIMIT = {
    windowSeconds: 60,
    maxRequests: 30,
    prefix: 'institution-credentials-confirm-ip',
} as const;

const CONFIRM_USER_QUOTA = {
    windowSeconds: 60,
    maxRequests: 30,
    prefix: 'institution-credentials-confirm-user',
} as const;

const confirmCredentialItemSchema = z.object({
    tokenId: z.string().trim().min(1, 'tokenId is required'),
    studentId: z.string().uuid('studentId must be a student on your list'),
    metadata: z.record(z.string(), z.unknown()),
    documentPath: z.string().trim().min(1).max(500).nullable().optional(),
    documentSha256: z
        .string()
        .trim()
        .regex(/^[a-fA-F0-9]{64}$/, 'documentSha256 must be a 64-character hex digest')
        .nullable()
        .optional(),
});

const uploadedDocumentName = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\.(?:pdf|jpg|png)$/;

const confirmRequestSchema = z.object({
    transactionHash: z.string().trim().min(1, 'transactionHash is required'),
    credentials: z.array(confirmCredentialItemSchema).min(1).max(20),
});

function hasNonEmptyMetadata(metadata: unknown): boolean {
    return (
        Boolean(metadata) &&
        typeof metadata === 'object' &&
        !Array.isArray(metadata) &&
        Object.keys(metadata as Record<string, unknown>).length > 0
    );
}

/**
 * POST /api/institution/credentials/confirm
 *
 * Verifies an on-chain issuance transaction via Soroban RPC and persists the
 * credential rows using the service role (Issue #346).
 */
export async function POST(request: NextRequest) {
    const requestId = request.headers.get('x-request-id') || 'unknown';

    try {
        const ipRateLimitResponse = await enforceRateLimit(request, CONFIRM_IP_RATE_LIMIT);
        if (ipRateLimitResponse) {
            return ipRateLimitResponse;
        }

        const authCheck = await requireInstitutionRequest(request);
        if (!authCheck.ok) {
            return NextResponse.json(
                { success: false, error: authCheck.error },
                { status: authCheck.status },
            );
        }

        if (authCheck.memberRole && !canWrite(authCheck.memberRole)) {
            return NextResponse.json(
                { success: false, error: 'Your role is read-only and cannot confirm credentials.' },
                { status: 403 },
            );
        }

        if (!authCheck.institutionId || !authCheck.memberRole) {
            return NextResponse.json(
                { success: false, error: 'Your account is not linked to an institution.' },
                { status: 403 },
            );
        }

        const userRateLimitResponse = await enforceRateLimit(request, {
            ...CONFIRM_USER_QUOTA,
            identifier: authCheck.userId,
        });
        if (userRateLimitResponse) {
            return userRateLimitResponse;
        }

        const rawBody = await request.json().catch(() => null);
        const parsed = confirmRequestSchema.safeParse(rawBody);
        if (!parsed.success) {
            return NextResponse.json(
                {
                    success: false,
                    error: parsed.error.issues[0]?.message || 'Invalid confirmation payload',
                },
                { status: 400 },
            );
        }

        const tokenIds = parsed.data.credentials.map((item) => item.tokenId);
        if (new Set(tokenIds).size !== tokenIds.length) {
            return NextResponse.json(
                { success: false, error: 'Duplicate tokenId in confirmation payload' },
                { status: 400 },
            );
        }

        const documentPrefix = `${authCheck.institutionId}/`;
        for (const { documentPath, documentSha256 } of parsed.data.credentials) {
            if (!documentPath && !documentSha256) continue;
            if (
                !documentPath ||
                !documentSha256 ||
                !documentPath.startsWith(documentPrefix) ||
                !uploadedDocumentName.test(documentPath.slice(documentPrefix.length))
            ) {
                return NextResponse.json(
                    { success: false, error: 'Invalid institution credential document' },
                    { status: 400 },
                );
            }
        }

        const supabase = getServiceRoleClient();
        const { data: institution, error: instError } = await supabase
            .from('institutions')
            .select('id, wallet_address')
            .eq('id', authCheck.institutionId)
            .maybeSingle();

        if (instError) {
            throw instError;
        }

        if (!institution?.wallet_address) {
            return NextResponse.json(
                {
                    success: false,
                    error: 'Your institution does not have a linked wallet address.',
                },
                { status: 403 },
            );
        }

        const studentIds = [...new Set(parsed.data.credentials.map((item) => item.studentId))];
        const { data: ownStudents, error: studentError } = await supabase
            .from('students')
            .select('id')
            .eq('institution_id', authCheck.institutionId)
            .in('id', studentIds);
        if (studentError) throw studentError;
        if (ownStudents?.length !== studentIds.length) {
            return NextResponse.json(
                { success: false, error: 'A student in this request is not on your list.' },
                { status: 403 },
            );
        }

        const verification = await verifyIssuedCredentialsTransaction({
            transactionHash: parsed.data.transactionHash,
            institutionWallet: institution.wallet_address,
            credentials: parsed.data.credentials.map((item) => ({
                tokenId: item.tokenId,
                studentId: item.studentId,
                metadata: item.metadata as unknown as AcrediaVerifiableCredential,
                documentPath: item.documentPath ?? null,
                documentSha256: item.documentSha256?.toLowerCase() ?? null,
            })),
        });

        if (!verification.ok) {
            return NextResponse.json(
                {
                    success: false,
                    code: verification.code,
                    error: verification.message,
                },
                { status: verification.status },
            );
        }

        if (
            verification.rows.some(
                ({ documentSha256, metadata }) => documentSha256 && !metadata.evidence.some(
                    (evidence) => evidence.id === documentEvidenceId(documentSha256),
                ),
            )
        ) {
            return NextResponse.json(
                { success: false, error: 'Document hash does not match the credential evidence' },
                { status: 422 },
            );
        }

        const { data: existingRows, error: existingError } = await supabase
            .from('credentials')
            .select('token_id, blockchain_hash, metadata')
            .in('token_id', tokenIds);

        if (existingError) {
            throw existingError;
        }

        // A token ID is issued once per contract, so a row from any other
        // transaction is a different credential: one from a contract this
        // database was used with before. Overwriting it would destroy that
        // record and give the new credential its revocation status.
        const conflicting = (existingRows ?? []).filter(
            (existing) => existing.blockchain_hash !== verification.transactionHash,
        );
        if (conflicting.length > 0) {
            structuredLog('ERROR', 'Token ID already stored for another contract', requestId, {
                tokenIds: conflicting.map((existing) => existing.token_id),
                contractId: verification.contractId,
            });
            return NextResponse.json(
                {
                    success: false,
                    code: 'token-conflict',
                    error: 'The credential was issued on Stellar, but Acredia already holds a different credential with this token ID. Do not issue it again. Contact Acredia.',
                },
                { status: 409 },
            );
        }

        const alreadyConfirmedTokens = new Set<string>();
        for (const existing of existingRows ?? []) {
            if (hasNonEmptyMetadata(existing.metadata)) {
                alreadyConfirmedTokens.add(String(existing.token_id));
            }
        }

        const rowsToWrite = verification.rows.filter(
            (row) => !alreadyConfirmedTokens.has(row.tokenId),
        );

        if (rowsToWrite.length === 0) {
            return NextResponse.json({
                success: true,
                confirmedTokenIds: tokenIds,
                alreadyConfirmed: true,
            });
        }

        // Upsert on token_id so any status-only row the indexer inserted first
        // is completed with the verified content. The DB defaults new rows to
        // active. Leave revocation columns out so a merge preserves chain status.
        const upsertPayloads = rowsToWrite.map((row) => ({
            student_id: row.studentId,
            student_wallet_address: row.studentWalletAddress,
            institution_id: authCheck.institutionId,
            issuer_wallet_address: row.issuerWalletAddress,
            issued_by_wallet_address: row.issuedByWalletAddress,
            token_id: row.tokenId,
            ipfs_hash: null,
            document_path: row.documentPath,
            document_sha256: row.documentSha256,
            expires_at: row.expiresAtIso,
            blockchain_hash: verification.transactionHash,
            metadata: row.metadata,
            metadata_schema_version: row.metadataSchemaVersion,
            hash_algorithm: row.hashAlgorithm,
            issued_at: row.issuedAtIso,
        }));

        const { error: upsertError } = await supabase
            .from('credentials')
            .upsert(upsertPayloads, { onConflict: 'token_id' });

        if (upsertError) {
            structuredLog('ERROR', 'Failed to persist confirmed credentials', requestId, {
                error: upsertError,
                institutionId: authCheck.institutionId,
            });
            return NextResponse.json(
                { success: false, error: 'Failed to save confirmed credentials' },
                { status: 500 },
            );
        }

        return NextResponse.json({
            success: true,
            confirmedTokenIds: tokenIds,
            alreadyConfirmed: false,
        });
    } catch (error) {
        captureException(error, { requestId, context: 'POST /api/institution/credentials/confirm' });
        return NextResponse.json(
            { success: false, error: 'Failed to confirm issued credentials' },
            { status: 500 },
        );
    }
}
