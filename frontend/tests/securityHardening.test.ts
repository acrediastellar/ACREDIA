import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import { toCsv } from '../src/lib/analyticsAggregation';
import { documentMatchesType } from '../src/lib/credentialDocuments';
import { authorizeCronRequest } from '../src/lib/cronAuth';
import { containsPattern, dateParam } from '../src/lib/searchFilters';

vi.mock('../src/lib/notificationUnsubscribe', () => ({ createUnsubscribeToken: () => 'token' }));

const { buildCredentialIssuedEmail, buildCredentialRevokedEmail, buildInstitutionVerifiedEmail } = await import(
    '../src/lib/emailTemplates'
);

describe('search terms in PostgREST filters', () => {
    it('keeps commas and parentheses inside the quoted value', () => {
        expect(containsPattern('a,revoked.eq.true)')).toBe('"%a,revoked.eq.true)%"');
    });

    it('cannot be closed early by a quote or a backslash', () => {
        expect(containsPattern('a",b')).toBe('"%a\\",b%"');
        expect(containsPattern('a\\')).toBe('"%a\\\\\\\\%"');
    });

    it('matches % and _ literally', () => {
        expect(containsPattern('50%_')).toBe('"%50\\\\%\\\\_%"');
    });

    it('accepts only real dates', () => {
        expect(dateParam('2026-12-30')).toBe('2026-12-30');
        for (const bad of [null, '', '2026-02-30', '2026-13-01', '2026-12-30,x', 'yesterday']) {
            expect(dateParam(bad)).toBeNull();
        }
    });
});

describe('emails', () => {
    it('show names as text, never as markup', () => {
        const attack = '<a href="https://evil.test">Click</a>';
        for (const html of [
            buildCredentialIssuedEmail(attack, attack, 'https://x.test/"><b>', 'user'),
            buildCredentialRevokedEmail(attack, attack, 'user'),
            buildInstitutionVerifiedEmail(attack, 'user'),
        ]) {
            expect(html).not.toContain('<a href="https://evil.test"');
            expect(html).not.toContain('"><b>');
            expect(html).toContain('&lt;a href=&quot;https://evil.test&quot;&gt;');
        }
    });
});

describe('credential export', () => {
    it.each(['=HYPERLINK("https://evil.test")', '+1', '-1', '@SUM(A1)', '\t=1'])(
        'stops a spreadsheet running %j as a formula',
        (studentName) => {
            const csv = toCsv([
                { token_id: '1', issued_at: '2026-01-01', revoked: false, metadata: { credentialData: { studentName } } },
            ]);
            expect(csv).toContain(`"'${studentName.replace(/"/g, '""')}"`);
        },
    );
});

describe('uploaded documents', () => {
    const bytes = (...values: number[]) => new Uint8Array(values);
    const text = (value: string) => new TextEncoder().encode(value);

    it('accepts files that are what they claim', () => {
        expect(documentMatchesType(text('%PDF-1.7\n'), 'application/pdf')).toBe(true);
        expect(documentMatchesType(bytes(0xff, 0xd8, 0xff, 0xe0), 'image/jpeg')).toBe(true);
        expect(documentMatchesType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), 'image/png')).toBe(true);
    });

    it('refuses anything else, whatever the browser says', () => {
        for (const type of ['application/pdf', 'image/jpeg', 'image/png', 'text/html']) {
            expect(documentMatchesType(text('<script>alert(1)</script>'), type)).toBe(false);
            expect(documentMatchesType(new Uint8Array(), type)).toBe(false);
        }
    });
});

describe('cron secret', () => {
    const call = (value: string) =>
        authorizeCronRequest(
            new NextRequest('http://localhost/api/cron/retention', { headers: { authorization: `Bearer ${value}` } }),
            'the-secret',
        ).ok;

    it('accepts only the exact secret, whatever the length offered', () => {
        expect(call('the-secret')).toBe(true);
        for (const wrong of ['the-secreT', 'the', 'the-secret-and-more']) expect(call(wrong)).toBe(false);
    });
});
