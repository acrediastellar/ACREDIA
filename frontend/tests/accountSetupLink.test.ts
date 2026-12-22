import type { SupabaseClient } from '@supabase/supabase-js';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { generateAccountSetupLink } from '../src/lib/accountSetupLink';

describe('generateAccountSetupLink', () => {
    it('asks for a recovery link, which works for an already confirmed account', async () => {
        const generateLink = vi.fn(async () => ({ data: {}, error: null }));
        const client = { auth: { admin: { generateLink } } } as unknown as SupabaseClient;

        await generateAccountSetupLink(client, 'poc@uni.test', 'https://acredia.test/auth/accept-invite');

        expect(generateLink).toHaveBeenCalledWith({
            type: 'recovery',
            email: 'poc@uni.test',
            options: { redirectTo: 'https://acredia.test/auth/accept-invite' },
        });
    });

    it('no API route asks Supabase for an invite link directly', () => {
        const root = path.resolve(__dirname, '../src/app/api');
        const offenders = readdirSync(root, { recursive: true, encoding: 'utf8' })
            .filter((file) => file.endsWith('.ts'))
            .filter((file) =>
                /generateLink\(\{\s*type: (?:'invite'|linkType)/.test(readFileSync(path.join(root, file), 'utf8')),
            );
        expect(offenders).toEqual([]);
    });
});
