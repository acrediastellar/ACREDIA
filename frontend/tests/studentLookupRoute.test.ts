import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSupabase } from './helpers/fakeSupabase';

const { mockAuth, mockClient } = vi.hoisted(() => ({ mockAuth: vi.fn(), mockClient: vi.fn() }));

vi.mock('../src/lib/serverAuth', () => ({
    requireInstitutionRequest: mockAuth,
    getServiceRoleClient: mockClient,
}));
vi.mock('../src/lib/rateLimit', () => ({ enforceRateLimit: vi.fn(async () => null) }));
vi.mock('../src/lib/supabase', () => ({ supabase: {} }));

import { POST } from '../src/app/api/institution/students/lookup/route';

const lookUp = (students: unknown) =>
    POST(
        new NextRequest('https://acredia.test/api/institution/students/lookup', {
            method: 'POST',
            body: JSON.stringify({ students }),
        }),
    );

describe('POST /api/institution/students/lookup', () => {
    beforeEach(() => {
        const student = (id: string, over: object) => ({ id, institution_id: 'inst-1', status: 'active', name: id, ...over });
        mockAuth.mockResolvedValue({ ok: true, userId: 'u', institutionId: 'inst-1', memberRole: 'issuer' });
        mockClient.mockReturnValue(
            createFakeSupabase({
                students: [
                    student('ada', { email: 'ada@x.test', student_ref: 'R1', auth_user_id: 'acc-ada' }),
                    student('ben', { email: 'ben@x.test', student_ref: 'R2', status: 'invited' }),
                    student('gone', { email: 'gone@x.test', status: 'deactivated' }),
                    student('other', { email: 'other@x.test', institution_id: 'inst-2' }),
                ],
                student_wallets: [{ auth_user_id: 'acc-ada', wallet_address: 'GADA' }],
            }).client,
        );
    });

    it('answers in order, with the linked wallet or the reason there is no student', async () => {
        const response = await lookUp([
            { studentRef: 'R2' },
            { email: 'ADA@x.test ', studentRef: 'R1' },
            { email: 'other@x.test' },
            { email: 'ada@x.test', studentRef: 'R2' },
            { email: 'gone@x.test' },
            {},
        ]);
        const { results } = await response.json();

        // Not yet signed up: can still be issued to.
        expect(results[0].student).toMatchObject({ id: 'ben', walletAddress: null });
        expect(results[1].student).toMatchObject({ id: 'ada', walletAddress: 'GADA' });
        // Another institution's student looks the same as one who does not exist.
        expect(results[2].error).toContain('No student on your list has the email other@x.test');
        expect(results[3].error).toContain('two different students');
        expect(results[4].error).toContain('deactivated');
        expect(results[5].error).toContain('email or student ID');
    });

    it('refuses a read-only member', async () => {
        mockAuth.mockResolvedValue({ ok: true, userId: 'u', institutionId: 'inst-1', memberRole: 'viewer' });
        expect((await lookUp([{ email: 'ada@x.test' }])).status).toBe(403);
    });
});
