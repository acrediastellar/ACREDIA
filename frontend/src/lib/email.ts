import nodemailer from 'nodemailer';
import { CONTACT_EMAIL } from './contact';

/**
 * Sends the app's own emails: credential notices and alerts. Sign-in emails
 * are sent by Supabase Auth, which has its own settings.
 *
 * Two providers, chosen by configuration alone:
 *   Resend  RESEND_API_KEY + EMAIL_FROM (an address on a verified domain)
 *   SMTP    SMTP_HOST + SMTP_USER + SMTP_PASSWORD, e.g. Gmail; EMAIL_FROM optional
 */

const SEND_TIMEOUT_MS = 15_000;

export interface EmailMessage {
    to: string;
    subject: string;
    html: string;
    /** The same key never sends twice, where the provider supports it. */
    idempotencyKey?: string;
}

/**
 * `retry`: this message may succeed later. `rejected`: it never will.
 * `provider`: nothing can be sent now (bad key, quota used up), so the caller
 * should stop rather than fail every message in turn.
 */
export type SendResult = { ok: true } | { ok: false; reason: 'retry' | 'rejected' | 'provider'; error: string };

const env = (name: string) => process.env[name]?.trim() || '';

export function emailProvider(): 'resend' | 'smtp' | null {
    if (env('RESEND_API_KEY') && env('EMAIL_FROM')) return 'resend';
    if (env('SMTP_HOST') && env('SMTP_USER') && env('SMTP_PASSWORD')) return 'smtp';
    return null;
}

/**
 * Notices per 24 hours, below the provider's own limit (Resend free 100,
 * Gmail 500) because sign-in emails use the same account.
 */
export function emailDailyLimit(): number {
    const configured = Number(env('EMAIL_DAILY_LIMIT'));
    if (Number.isInteger(configured) && configured > 0) return configured;
    return emailProvider() === 'resend' ? 70 : 300;
}

async function sendWithResend(message: EmailMessage): Promise<SendResult> {
    const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${env('RESEND_API_KEY')}`,
            ...(message.idempotencyKey ? { 'Idempotency-Key': message.idempotencyKey } : {}),
        },
        body: JSON.stringify({
            from: env('EMAIL_FROM'),
            reply_to: CONTACT_EMAIL,
            to: [message.to],
            subject: message.subject,
            html: message.html,
        }),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (response.ok) return { ok: true };

    const body = (await response.json().catch(() => null)) as { name?: string } | null;
    const error = `Resend answered ${response.status}${body?.name ? ` (${body.name})` : ''}`;
    if ([401, 403, 429].includes(response.status)) return { ok: false, reason: 'provider', error };
    if ([400, 422].includes(response.status)) return { ok: false, reason: 'rejected', error };
    return { ok: false, reason: 'retry', error };
}

async function sendWithSmtp(message: EmailMessage): Promise<SendResult> {
    const port = Number(env('SMTP_PORT')) || 465;
    const onThisComputer = ['127.0.0.1', 'localhost'].includes(env('SMTP_HOST'));
    const transport = nodemailer.createTransport({
        host: env('SMTP_HOST'),
        port,
        secure: port === 465,
        // Never send the password over an unencrypted connection, except to a
        // local test mailbox.
        requireTLS: port !== 465 && !onThisComputer,
        auth: { user: env('SMTP_USER'), pass: env('SMTP_PASSWORD') },
        connectionTimeout: SEND_TIMEOUT_MS,
        greetingTimeout: SEND_TIMEOUT_MS,
        socketTimeout: SEND_TIMEOUT_MS,
    });
    try {
        await transport.sendMail({
            from: env('EMAIL_FROM') || `Acredia <${env('SMTP_USER')}>`,
            replyTo: CONTACT_EMAIL,
            to: message.to,
            subject: message.subject,
            html: message.html,
        });
        return { ok: true };
    } catch (cause) {
        const { code, responseCode, command } = cause as { code?: string; responseCode?: number; command?: string };
        // The reply text can repeat the recipient's address, so it is left out.
        const problem =
            code === 'EAUTH' ? 'The mail server refused our sign-in'
            : responseCode ? 'The mail server refused the email'
            : 'The mail server could not be reached';
        const error = `${problem} (${[code, responseCode].filter(Boolean).join(' ') || 'no details'})`;
        if (code === 'EAUTH') return { ok: false, reason: 'provider', error };
        if (command === 'RCPT TO' && responseCode && responseCode >= 500) return { ok: false, reason: 'rejected', error };
        // Gmail's "daily sending limit exceeded" is a 550 after the message, or a 454 at sign-in.
        if (responseCode === 550 || responseCode === 454) return { ok: false, reason: 'provider', error };
        return { ok: false, reason: 'retry', error };
    } finally {
        transport.close();
    }
}

export async function sendEmail(message: EmailMessage): Promise<SendResult> {
    const provider = emailProvider();
    if (!provider) return { ok: false, reason: 'provider', error: 'Email is not configured' };
    try {
        return provider === 'resend' ? await sendWithResend(message) : await sendWithSmtp(message);
    } catch (cause) {
        const name = cause instanceof Error ? cause.name : 'Error';
        return { ok: false, reason: 'retry', error: `Email provider did not answer (${name})` };
    }
}
