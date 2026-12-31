import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { sendMail, createTransport } = vi.hoisted(() => {
    const sendMail = vi.fn();
    return { sendMail, createTransport: vi.fn(() => ({ sendMail, close: vi.fn() })) };
});
vi.mock('nodemailer', () => ({ default: { createTransport } }));

import { emailDailyLimit, emailProvider, sendEmail } from '@/lib/email';

const message = { to: 'ada@uni.test', subject: 'Hi', html: '<p>Hi</p>', idempotencyKey: 'job-1' };
const resend = () => {
    vi.stubEnv('RESEND_API_KEY', 're_test');
    vi.stubEnv('EMAIL_FROM', 'Acredia <notices@acredia.test>');
};
const smtp = () => {
    vi.stubEnv('SMTP_HOST', 'smtp.gmail.com');
    vi.stubEnv('SMTP_USER', 'sender@gmail.test');
    vi.stubEnv('SMTP_PASSWORD', 'app-password');
};

beforeEach(() => {
    vi.clearAllMocks();
    for (const name of ['RESEND_API_KEY', 'EMAIL_FROM', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_PORT', 'EMAIL_DAILY_LIMIT']) {
        vi.stubEnv(name, '');
    }
});
afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

describe('choosing a provider', () => {
    it('uses none until one is fully set up', async () => {
        expect(emailProvider()).toBeNull();
        vi.stubEnv('RESEND_API_KEY', 're_test'); // no sender address yet
        expect(emailProvider()).toBeNull();
        expect(await sendEmail(message)).toMatchObject({ ok: false, reason: 'provider' });
    });

    it('stays below each provider’s own daily limit', () => {
        smtp();
        expect([emailProvider(), emailDailyLimit()]).toEqual(['smtp', 300]);
        resend();
        expect([emailProvider(), emailDailyLimit()]).toEqual(['resend', 70]);
        vi.stubEnv('EMAIL_DAILY_LIMIT', '2000');
        expect(emailDailyLimit()).toBe(2000);
    });
});

describe('Resend', () => {
    it('sends with a key that stops duplicates', async () => {
        resend();
        const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ id: 'x' }));
        vi.stubGlobal('fetch', fetchMock);
        expect(await sendEmail(message)).toEqual({ ok: true });
        const init = fetchMock.mock.calls[0][1];
        expect((init.headers as Record<string, string>)['Idempotency-Key']).toBe('job-1');
        expect(JSON.parse(String(init.body))).toMatchObject({ from: 'Acredia <notices@acredia.test>', to: ['ada@uni.test'] });
    });

    it.each([
        [401, 'provider'], [403, 'provider'], [429, 'provider'],
        [422, 'rejected'], [500, 'retry'], [409, 'retry'],
    ])('reads status %i as "%s"', async (status, reason) => {
        resend();
        vi.stubGlobal('fetch', async () => Response.json({ name: 'some_error', message: 'ada@uni.test' }, { status }));
        const result = await sendEmail(message);
        expect(result).toMatchObject({ ok: false, reason });
        expect(JSON.stringify(result)).not.toContain('ada@uni.test');
    });

    it('retries when it does not answer', async () => {
        resend();
        vi.stubGlobal('fetch', async () => { throw new DOMException('slow', 'TimeoutError'); });
        expect(await sendEmail(message)).toMatchObject({ ok: false, reason: 'retry' });
    });
});

describe('SMTP', () => {
    it('always encrypts the connection', async () => {
        smtp();
        sendMail.mockResolvedValue({});
        expect(await sendEmail(message)).toEqual({ ok: true });
        expect(createTransport).toHaveBeenLastCalledWith(expect.objectContaining({ port: 465, secure: true }));
        vi.stubEnv('SMTP_PORT', '587');
        await sendEmail(message);
        expect(createTransport).toHaveBeenLastCalledWith(expect.objectContaining({ secure: false, requireTLS: true }));
    });

    it.each([
        [{ code: 'EAUTH', responseCode: 535 }, 'provider'],
        [{ code: 'EENVELOPE', responseCode: 550, command: 'RCPT TO' }, 'rejected'],
        [{ code: 'EMESSAGE', responseCode: 550, command: 'DATA' }, 'provider'],
        [{ code: 'ETIMEDOUT' }, 'retry'],
    ])('reads %o as "%s"', async (failure, reason) => {
        smtp();
        sendMail.mockRejectedValue(Object.assign(new Error('ada@uni.test refused'), failure));
        const result = await sendEmail(message);
        expect(result).toMatchObject({ ok: false, reason });
        expect(JSON.stringify(result)).not.toContain('ada@uni.test');
    });
});
