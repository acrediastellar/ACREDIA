import { createHash } from 'node:crypto';
import { after } from 'next/server';
import { setErrorSink, structuredLog, type CapturedError } from './debug';
import { enqueueEmail, sendQueuedEmailsSoon } from './emailQueue';
import { serverRuntimeConfig } from './runtimeConfig';
import { getServiceRoleClient } from './serverAuth';

/**
 * Saves server errors in the database, one row per distinct error, and emails
 * the administrators about new ones (ADR 0014). Registered for the Node.js
 * server by `instrumentation.ts`; browsers never load this file.
 */

/** Removes what could identify a person or give access. */
export function redactText(text: string): string {
    return text
        .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
        .replace(/\beyJ[\w-]+\.[\w-]+(\.[\w-]+)?/g, '[token]')
        .replace(/\b(Bearer|Basic)\s+\S+/gi, '$1 [token]')
        .replace(/\b[SG][A-Z2-7]{55}\b/g, '[stellar-key]')
        .replace(/(https?:\/\/[^\s?#"')]+)[?#][^\s"')]*/g, '$1')
        .replace(/\b(sb_secret|sb_publishable|re|sk)_[\w-]{8,}/g, '[key]')
        .replace(/\b[0-9a-f]{32,}\b/gi, '[hex]');
}

/** The same fault gives the same value, whichever record or person hit it. */
export function errorFingerprint(message: string, stack: string | undefined, context: unknown): string {
    const general = message
        .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, '#')
        .replace(/\d+/g, '#');
    // Only our own first frame: line numbers in bundles change with each release.
    const frame = stack?.split('\n').find((line) => line.trim().startsWith('at '))?.trim().split(/[ (]/)[1] ?? '';
    return createHash('sha256').update(`${String(context ?? '')}|${general}|${frame}`).digest('hex').slice(0, 32);
}

export function alertRecipients(): string[] {
    const configured = (process.env.ALERT_EMAIL ?? '').split(',').map((address) => address.trim()).filter(Boolean);
    return configured.length > 0 ? configured : serverRuntimeConfig.admin.emailAllowlist;
}

/** Enough to notice a problem, few enough not to use up the day's emails. */
const MAX_ALERTS_PER_HOUR = 5;

export async function saveError(captured: CapturedError): Promise<void> {
    const supabase = getServiceRoleClient();
    const message = redactText(captured.message).slice(0, 1000) || 'Unknown error';
    const stack = captured.stack ? redactText(captured.stack).slice(0, 6000) : null;
    const context = JSON.parse(redactText(JSON.stringify(captured.context ?? {}))) as Record<string, unknown>;
    const fingerprint = errorFingerprint(message, stack ?? undefined, context.context);

    const { data: isNew, error } = await supabase.rpc('record_app_error', {
        p_fingerprint: fingerprint, p_message: message, p_stack: stack, p_context: context,
    });
    if (error) throw new Error(error.message);
    if (isNew !== true) return;

    const { count, error: countError } = await supabase.from('jobs')
        .select('id', { count: 'exact', head: true })
        .eq('name', 'send_email')
        .eq('payload->>type', 'alert')
        .gte('created_at', new Date(Date.now() - 3_600_000).toISOString());
    if (countError) throw new Error(countError.message);
    const recipients = alertRecipients();
    if ((count ?? 0) >= MAX_ALERTS_PER_HOUR * Math.max(recipients.length, 1)) return;

    const place = typeof context.context === 'string' ? context.context : 'the server';
    const day = new Date().toISOString().slice(0, 10);
    for (const to of recipients) {
        const recipient = createHash('sha256').update(to).digest('hex').slice(0, 12);
        await enqueueEmail(
            supabase,
            {
                to, type: 'alert',
                subject: 'Acredia alert: something needs attention',
                payload: { summary: message.slice(0, 300), details: `Where: ${place}` },
            },
            `alert:${fingerprint}:${day}:${recipient}`,
        );
    }
    sendQueuedEmailsSoon();
}

/** At most this many saves a minute from one server instance, so a flood cannot overload the database. */
const MAX_SAVES_PER_MINUTE = 60;
let windowStart = 0;
let savedInWindow = 0;

export function reportError(captured: CapturedError): void {
    const now = Date.now();
    if (now - windowStart > 60_000) {
        windowStart = now;
        savedInWindow = 0;
    }
    if (++savedInWindow > MAX_SAVES_PER_MINUTE) return;

    // Reporting must never throw, nor report itself.
    const save = () => saveError(captured).catch((cause: unknown) => {
        structuredLog('ERROR', 'An error could not be saved', 'errorReports', {
            reason: cause instanceof Error ? cause.message : 'unknown',
        });
    });
    try {
        // Keeps the function alive until the save is done.
        after(save);
    } catch {
        void save();
    }
}

export function registerErrorReports(): void {
    setErrorSink(reportError);
}
