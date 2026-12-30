import { describe, expect, it, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { exampleCookieHeader } from './fixtures/cookieRequest';

type MockDbState = {
    // No auth_user_id: the column was dropped (#308); the POC is found by membership.
    institution: { id: string; name: string; email: string } | null;
    profiles: Record<string, { id: string; email: string; role: string; is_active: boolean; deactivated_at?: string | null; deactivated_reason?: string | null }>;
    institutionUsers: Array<{ institution_id: string; auth_user_id: string; role: string; is_active: boolean; status?: string }>;
    auditLogs: Array<Record<string, unknown>>;
    authUserEmail: string;
    profileRole: string;
    /** Makes the current-owner membership lookup fail (#308: it is the only record of the POC). */
    ownerLookupError: { message: string } | null;
    /** Makes deactivating the old POC's membership fail. */
    deactivateMembershipError: { message: string } | null;
};

const state: MockDbState = {
    institution: {
        id: '11111111-1111-4111-a111-111111111111',
        name: 'Oxford University',
        email: 'old.poc@oxford.edu',
    },
    profiles: {
        'user-old-poc': {
            id: 'user-old-poc',
            email: 'old.poc@oxford.edu',
            role: 'institution',
            is_active: true,
        },
    },
    institutionUsers: [
        {
            institution_id: '11111111-1111-4111-a111-111111111111',
            auth_user_id: 'user-old-poc',
            role: 'poc',
            is_active: true,
        },
    ],
    auditLogs: [],
    authUserEmail: 'admin@example.com',
    profileRole: 'admin',
    ownerLookupError: null,
    deactivateMembershipError: null,
};

/** `institution_users` lookup of the owners, as the route chains it. */
function ownerLookup() {
    const builder: Record<string, unknown> = {};
    for (const method of ['eq', 'in', 'order', 'limit']) builder[method] = () => builder;
    builder.then = (resolve: (value: unknown) => void) => {
        if (state.ownerLookupError) return resolve({ data: null, error: state.ownerLookupError });
        resolve({
            data: state.institutionUsers
                .filter((u) => ['owner', 'poc'].includes(u.role))
                .map((u) => ({ auth_user_id: u.auth_user_id, status: u.status ?? 'active' })),
            error: null,
        });
    };
    return builder;
}

vi.mock('@supabase/supabase-js', async () => {
    const { cookieSessionAuth } = await import('./fixtures/cookieRequest');
    return {
    createClient: vi.fn((_url: string, key: string) => {
        if (key === 'anon-key') {
            return {
                auth: cookieSessionAuth(vi.fn(async () => ({
                    data: { user: { id: 'admin-user-id', factors: [{ status: 'verified' }] } },
                    error: null,
                }))),
            };
        }

        return {
            auth: {
                admin: {
                    getUserById: vi.fn(async () => ({
                        // `requireAdminRequest` forwards this whole user object
                        // into `resolveUserRole`, which looks up
                        // profiles.id — so `id` must be present, not just email.
                        data: { user: { id: 'admin-user-id', email: state.authUserEmail } },
                        error: null,
                    })),
                    createUser: vi.fn(async ({ email, user_metadata }: { email: string; user_metadata?: { name?: string } }) => {
                        const newId = `user-${email.split('@')[0]}`;
                        return {
                            data: {
                                user: {
                                    id: newId,
                                    email,
                                    user_metadata,
                                },
                            },
                            error: null,
                        };
                    }),
                    listUsers: vi.fn(async () => ({
                        data: { users: [] },
                        error: null,
                    })),
                    generateLink: vi.fn(async ({ type, email: _email }: { type: string; email: string }) => ({
                        data: {
                            properties: {
                                action_link: `https://example.supabase.co/auth/v1/verify?token=mock-${type}-token&type=${type}&redirect_to=http://localhost:3000/auth/reset-password`,
                            },
                        },
                        error: null,
                    })),
                },
            },
            from: vi.fn((tableName: string) => ({
                select: vi.fn(() => tableName === 'institution_users' ? ownerLookup() : ({
                    in: vi.fn(async (_col: string, ids: string[]) => ({
                        data: ids.map((id) => state.profiles[id]).filter(Boolean),
                        error: null,
                    })),
                    eq: vi.fn((col: string, val: string) => ({
                        maybeSingle: vi.fn(async () => {
                            if (tableName === 'profiles') {
                                if (col === 'id' && val === 'admin-user-id') {
                                    return { data: { role: state.profileRole }, error: null };
                                }
                                return { data: state.profiles[val] || null, error: null };
                            }
                            if (tableName === 'institutions') {
                                return { data: state.institution, error: null };
                            }
                            return { data: null, error: null };
                        }),
                        order: vi.fn(() => ({
                            limit: vi.fn(async () => ({ data: state.auditLogs, error: null })),
                        })),
                    })),
                })),
                update: vi.fn((updates: Record<string, unknown>) => ({
                    eq: vi.fn((col1: string, val1: string) => {
                        if (tableName === 'profiles' && col1 === 'id') {
                            if (state.profiles[val1]) {
                                Object.assign(state.profiles[val1], updates);
                            }
                        }
                        if (tableName === 'institutions' && col1 === 'id') {
                            if (state.institution) {
                                Object.assign(state.institution, updates);
                            }
                        }
                        return {
                            eq: vi.fn((col2: string, val2: string) => {
                                if (tableName === 'institution_users') {
                                    if (state.deactivateMembershipError) {
                                        return Promise.resolve({ error: state.deactivateMembershipError });
                                    }
                                    const match = state.institutionUsers.find(
                                        (u) => u.institution_id === val1 && u.auth_user_id === val2,
                                    );
                                    if (match) {
                                        Object.assign(match, updates);
                                    }
                                }
                                return Promise.resolve({ error: null });
                            }),
                            then: (resolve: (arg: unknown) => unknown) => resolve({ error: null }),
                        };
                    }),
                })),
                upsert: vi.fn(async (data: Record<string, unknown>) => {
                    if (tableName === 'profiles') {
                        const id = data.id as string;
                        state.profiles[id] = {
                            id,
                            email: data.email as string,
                            role: data.role as string,
                            is_active: data.is_active as boolean,
                            deactivated_at: data.deactivated_at as string | null,
                            deactivated_reason: data.deactivated_reason as string | null,
                        };
                    }
                    if (tableName === 'institution_users') {
                        state.institutionUsers.push(data as unknown as MockDbState['institutionUsers'][0]);
                    }
                    return { error: null };
                }),
                insert: vi.fn(async (data: Record<string, unknown>) => {
                    if (tableName === 'admin_audit_logs') {
                        state.auditLogs.push(data);
                    }
                    return { error: null };
                }),
            })),
        };
    }),
    };
});
vi.mock('next/headers', async () => ({
    cookies: (await import('./fixtures/cookieRequest')).sessionCookieStore,
}));
// @supabase/ssr is externalized, so its own import of supabase-js bypasses the mock above.
vi.mock('@supabase/ssr', async () => ({
    createServerClient: async (url: string, key: string) =>
        (await import('@supabase/supabase-js')).createClient(url, key),
}));

describe('POST /api/admin/institutions/[id]/poc-handover', () => {
    beforeEach(() => {
        process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
        process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';
        process.env.ADMIN_EMAIL_ALLOWLIST = 'admin@example.com';

        state.institution = {
            id: '11111111-1111-4111-a111-111111111111',
            name: 'Oxford University',
            email: 'old.poc@oxford.edu',
        };
        state.profiles = {
            'user-old-poc': {
                id: 'user-old-poc',
                email: 'old.poc@oxford.edu',
                role: 'institution',
                is_active: true,
            },
        };
        state.institutionUsers = [
            {
                institution_id: '11111111-1111-4111-a111-111111111111',
                auth_user_id: 'user-old-poc',
                role: 'poc',
                is_active: true,
            },
        ];
        state.auditLogs = [];
        state.ownerLookupError = null;
        state.deactivateMembershipError = null;
    });

    it('successfully completes POC handover, deactivates old POC, provisions new POC and logs audit record', async () => {
        const { POST } = await import(
            '../src/app/api/admin/institutions/[id]/poc-handover/route'
        );

        const request = new NextRequest(
            'http://localhost:3000/api/admin/institutions/11111111-1111-4111-a111-111111111111/poc-handover',
            {
                method: 'POST',
                headers: new Headers({
                    cookie: exampleCookieHeader,
                    'content-type': 'application/json',
                    origin: 'http://localhost:3000',
                }),
                body: JSON.stringify({
                    newPocName: 'Dr. Alistair Finch',
                    newPocEmail: 'alistair.finch@oxford.edu',
                    requesterEmail: 'registrar@oxford.edu',
                    verificationMethod: 'Official registrar letter on university letterhead',
                    notes: 'Ticket #4092 - POC transition',
                }),
            },
        );

        const response = await POST(request, {
            params: Promise.resolve({ id: '11111111-1111-4111-a111-111111111111' }),
        });

        const json = await response.json();
        expect(response.status).toBe(200);
        expect(json.success).toBe(true);
        expect(json.inviteLink).toContain('mock-recovery-token');

        // Verify previous POC account is DEACTIVATED (is_active = false), never deleted
        expect(state.profiles['user-old-poc'].is_active).toBe(false);
        expect(state.profiles['user-old-poc'].deactivated_reason).toContain('Replaced during POC handover');

        // The old POC's membership, found via institution_users (#308), is deactivated
        // and the new POC becomes the active owner.
        expect(state.institutionUsers.find((u) => u.auth_user_id === 'user-old-poc')).toMatchObject({ status: 'deactivated' });
        expect(state.institutionUsers.find((u) => u.auth_user_id === 'user-alistair.finch')).toMatchObject({
            role: 'owner',
            status: 'active',
        });
        expect(state.auditLogs[0]).toMatchObject({ previous_poc_id: 'user-old-poc' });

        // Verify institution record updated with new POC email
        expect(state.institution?.email).toBe('alistair.finch@oxford.edu');

        // Verify audit log entry was created
        expect(state.auditLogs.length).toBe(1);
        expect(state.auditLogs[0]).toMatchObject({
            action: 'poc_handover',
            previous_poc_email: 'old.poc@oxford.edu',
            new_poc_email: 'alistair.finch@oxford.edu',
            requester_email: 'registrar@oxford.edu',
        });
    });

    function handoverRequest(newPocEmail = 'alistair.finch@oxford.edu') {
        return new NextRequest(
            'http://localhost:3000/api/admin/institutions/11111111-1111-4111-a111-111111111111/poc-handover',
            {
                method: 'POST',
                headers: new Headers({ cookie: exampleCookieHeader, 'content-type': 'application/json', origin: 'http://localhost:3000' }),
                body: JSON.stringify({
                    newPocName: 'Dr. Alistair Finch',
                    newPocEmail,
                    requesterEmail: 'registrar@oxford.edu',
                    verificationMethod: 'Official registrar letter on university letterhead',
                }),
            },
        );
    }

    it('fails closed when the current POC cannot be looked up, changing nothing (#308)', async () => {
        const { POST } = await import('../src/app/api/admin/institutions/[id]/poc-handover/route');
        state.ownerLookupError = { message: 'connection reset' };

        const response = await POST(handoverRequest(), {
            params: Promise.resolve({ id: '11111111-1111-4111-a111-111111111111' }),
        });

        expect(response.status).toBe(500);
        // The old POC keeps neither more nor less than before, and no one new got in.
        expect(state.profiles['user-old-poc'].is_active).toBe(true);
        expect(state.institution?.email).toBe('old.poc@oxford.edu');
        expect(state.institutionUsers).toHaveLength(1);
        expect(state.auditLogs).toHaveLength(0);
    });

    it('stops before provisioning a new POC when the old membership cannot be deactivated', async () => {
        const { POST } = await import('../src/app/api/admin/institutions/[id]/poc-handover/route');
        state.deactivateMembershipError = { message: 'permission denied' };

        const response = await POST(handoverRequest(), {
            params: Promise.resolve({ id: '11111111-1111-4111-a111-111111111111' }),
        });

        expect(response.status).toBe(500);
        expect(state.institution?.email).toBe('old.poc@oxford.edu');
        expect(state.institutionUsers.some((u) => u.auth_user_id === 'user-alistair.finch')).toBe(false);
    });

    async function handOver(newPocEmail?: string) {
        const { POST } = await import('../src/app/api/admin/institutions/[id]/poc-handover/route');
        return POST(handoverRequest(newPocEmail), {
            params: Promise.resolve({ id: '11111111-1111-4111-a111-111111111111' }),
        });
    }
    const member = (id: string) => state.institutionUsers.find((u) => u.auth_user_id === id);

    it('closes the open invitation of a contact who never accepted', async () => {
        state.institutionUsers[0].status = 'invited';

        expect((await handOver()).status).toBe(200);
        expect(member('user-old-poc')).toMatchObject({ status: 'deactivated' });
    });

    it('leaves other owners alone, also when an earlier attempt already removed the old contact', async () => {
        const colleague = { ...state.institutionUsers[0], auth_user_id: 'user-colleague', role: 'owner' };
        state.profiles['user-colleague'] = {
            id: 'user-colleague', email: 'colleague@oxford.edu', role: 'institution', is_active: true,
        };
        state.institutionUsers[0].status = 'deactivated';
        state.institutionUsers.unshift(colleague);

        expect((await handOver()).status).toBe(200);
        expect(member('user-colleague')?.status).toBeUndefined();
        expect(state.profiles['user-colleague'].is_active).toBe(true);
    });

    it('refuses an administrator’s email and changes nothing', async () => {
        const response = await handOver('admin@example.com');

        expect(response.status).toBe(409);
        expect(state.profiles['user-old-poc'].is_active).toBe(true);
        expect(state.institutionUsers).toHaveLength(1);
        expect(state.institution?.email).toBe('old.poc@oxford.edu');
    });

    it('rejects handover without required fields', async () => {
        const { POST } = await import(
            '../src/app/api/admin/institutions/[id]/poc-handover/route'
        );

        const request = new NextRequest(
            'http://localhost:3000/api/admin/institutions/11111111-1111-4111-a111-111111111111/poc-handover',
            {
                method: 'POST',
                headers: new Headers({
                    cookie: exampleCookieHeader,
                    'content-type': 'application/json',
                    origin: 'http://localhost:3000',
                }),
                body: JSON.stringify({
                    newPocName: 'A', // Too short
                    newPocEmail: 'invalid-email',
                }),
            },
        );

        const response = await POST(request, {
            params: Promise.resolve({ id: '11111111-1111-4111-a111-111111111111' }),
        });

        expect(response.status).toBe(400);
        const json = await response.json();
        expect(json.success).toBe(false);
    });
});
