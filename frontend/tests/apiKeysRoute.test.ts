import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetRateLimitStore } from '@/lib/rateLimit';

/** Who may see, create and revoke an institution's API keys. */

const { requireInstitutionRequest, insert, update, filters } = vi.hoisted(() => ({
    requireInstitutionRequest: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
    filters: [] as unknown[][],
}));

vi.mock('../src/lib/serverAuth', () => ({
    requireInstitutionRequest,
    getServiceRoleClient: () => ({
        from: () => ({
            select: () => ({ eq: () => ({ order: async () => ({ data: [], error: null }) }) }),
            insert: (row: unknown) => {
                insert(row);
                return { select: () => ({ single: async () => ({ data: { id: 'key-1' }, error: null }) }) };
            },
            update: (row: unknown) => {
                update(row);
                const query = {
                    eq: (...args: unknown[]) => (filters.push(args), query),
                    then: (resolve: (value: { error: null }) => void) => resolve({ error: null }),
                };
                return query;
            },
        }),
    }),
}));

import { DELETE, GET, POST } from '../src/app/api/institution/apikeys/route';

const KEY_ID = '0b9f3a52-7c1d-4f0e-9a55-1f2e3d4c5b6a';
const as = (memberRole: string | null) =>
    requireInstitutionRequest.mockResolvedValue({ ok: true, userId: 'u', institutionId: 'inst-1', memberRole });
const request = (method: string, body?: unknown) =>
    new NextRequest('http://localhost/api/institution/apikeys', {
        method,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

beforeEach(() => {
    vi.clearAllMocks();
    filters.length = 0;
    resetRateLimitStore();
});

describe('API keys', () => {
    it.each(['viewer', 'member', null])('refuses changes by a read-only member (%s)', async (role) => {
        as(role);
        expect((await POST(request('POST', { name: 'Admissions' }))).status).toBe(403);
        expect((await DELETE(request('DELETE', { id: KEY_ID }))).status).toBe(403);
        expect(insert).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
    });

    it('lets a read-only member see the keys, and says they cannot manage them', async () => {
        as('viewer');
        const res = await GET(request('GET'));
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({ apiKeys: [], canManage: false });
    });

    it.each(['owner', 'issuer'])('lets an %s create and revoke keys of their own institution', async (role) => {
        as(role);
        expect((await POST(request('POST', { name: ' Admissions ' }))).status).toBe(200);
        expect(insert).toHaveBeenCalledWith(expect.objectContaining({ institution_id: 'inst-1', name: 'Admissions' }));

        expect((await DELETE(request('DELETE', { id: KEY_ID }))).status).toBe(200);
        expect(filters).toEqual([
            ['id', KEY_ID],
            ['institution_id', 'inst-1'],
        ]);
    });

    it.each([{ name: 5 }, { name: '  ' }, { name: 'x'.repeat(101) }, {}, null])(
        'answers a bad name with 400, not a crash: %j',
        async (body) => {
            as('owner');
            expect((await POST(request('POST', body))).status).toBe(400);
        },
    );

    it('answers a bad id with 400', async () => {
        as('owner');
        expect((await DELETE(request('DELETE', { id: 'nope' }))).status).toBe(400);
    });
});
