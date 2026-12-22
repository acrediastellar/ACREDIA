import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { findStudentIdsByWallet } from '../src/lib/studentWalletLink';

const WALLET = 'GSTUDENT';
const ISSUER = 'institution-issuing';

function database(student: Record<string, unknown> | null, error: Error | null = null) {
    const lookup = vi.fn(async () => ({ data: student ? [student] : [], error }));
    return { lookup, client: { from: () => ({ select: () => ({ in: lookup }) }) } as unknown as SupabaseClient };
}

describe('matching a credential to a student by wallet', () => {
    const base = { id: 'student-1', wallet_address: WALLET };

    it.each([
        ['on the issuing roster', { institution_id: ISSUER, claimed_at: null }, true],
        ['claimed, on no roster', { institution_id: null, claimed_at: '2026-12-01' }, true],
        ['claimed, on another roster', { institution_id: 'other', claimed_at: '2026-12-01' }, true],
        ['unproven, on another roster', { institution_id: 'other', claimed_at: null }, false],
        ['unproven, on no roster', { institution_id: null, claimed_at: null }, false],
    ])('%s', async (_case, fields, linked) => {
        const { client } = database({ ...base, ...fields });
        const ids = await findStudentIdsByWallet(client, [WALLET], ISSUER);
        expect(ids.get(WALLET)).toBe(linked ? 'student-1' : undefined);
    });

    it('never treats an unknown issuer as a roster match', async () => {
        const { client } = database({ ...base, institution_id: null, claimed_at: null });
        expect((await findStudentIdsByWallet(client, [WALLET], null)).size).toBe(0);
    });

    it('skips the query when there is nothing to match, and reports errors', async () => {
        const empty = database(null);
        await findStudentIdsByWallet(empty.client, [], ISSUER);
        expect(empty.lookup).not.toHaveBeenCalled();
        await expect(findStudentIdsByWallet(database(null, new Error('down')).client, [WALLET], ISSUER)).rejects.toThrow('down');
    });
});
