import { after } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { captureException } from './debug';
import { emailDailyLimit, emailProvider, sendEmail } from './email';
import {
    buildAlertEmail,
    buildCredentialIssuedEmail,
    buildCredentialRevokedEmail,
    buildInstitutionVerifiedEmail,
} from './emailTemplates';
import { enqueueJob, type Job } from './queue';
import { getServiceRoleClient } from './serverAuth';

/** The email queue: rows in `jobs` named `send_email` (ADR 0014). */
export const EMAIL_QUEUE = 'send_email';

/** After this long a notice is old news, so it is dropped rather than sent. */
export const NOTICE_MAX_AGE_DAYS = 7;

export const EMAIL_MAX_ATTEMPTS = 5;
/** Wait before attempts 2, 3, 4 and 5. */
const RETRY_DELAYS_MINUTES = [5, 30, 120, 480];

export type NoticeType = 'issued' | 'revoked' | 'verified' | 'alert';

export interface EmailJobPayload {
    to: string;
    subject: string;
    type: NoticeType;
    /** The recipient's account, when they have one: their preferences apply. */
    userId?: string | null;
    payload: Record<string, string>;
}

export function enqueueEmail(client: SupabaseClient, payload: EmailJobPayload, idempotencyKey?: string) {
    return enqueueJob(client, EMAIL_QUEUE, { ...payload }, { idempotencyKey, maxAttempts: EMAIL_MAX_ATTEMPTS });
}

const PREFERENCE: Partial<Record<NoticeType, string>> = {
    issued: 'email_issued',
    revoked: 'email_revoked',
    verified: 'email_verified',
};

async function optedOut(client: SupabaseClient, notice: EmailJobPayload): Promise<boolean> {
    const preference = PREFERENCE[notice.type];
    if (!notice.userId || !preference) return false;
    const { data, error } = await client
        .from('profiles')
        .select('notification_preferences')
        .eq('id', notice.userId)
        .maybeSingle();
    // Unknown is not consent: the job is retried instead.
    if (error) throw new Error(`Notification preferences could not be read: ${error.message}`);
    return (data?.notification_preferences as Record<string, unknown> | null)?.[preference] === false;
}

function render({ type, payload, userId = null }: EmailJobPayload): string | null {
    switch (type) {
        case 'issued':
            return buildCredentialIssuedEmail(payload.studentName, payload.institutionName, payload.credentialUrl, userId);
        case 'revoked':
            return buildCredentialRevokedEmail(payload.studentName, payload.institutionName, userId);
        case 'verified':
            return buildInstitutionVerifiedEmail(payload.institutionName, userId);
        case 'alert':
            return buildAlertEmail(payload.summary, payload.details);
        default:
            return null;
    }
}

export interface EmailRunSummary {
    configured: boolean;
    sent: number;
    skipped: number;
    retried: number;
    failed: number;
    expired: number;
    limitReached: boolean;
    /** Why nothing more could be sent, when the provider refused us. */
    providerError: string | null;
}

/** Only while this run still holds the job, so a late answer never overwrites a newer run. */
async function settle(client: SupabaseClient, job: Job, workerId: string, changes: Record<string, unknown>) {
    const { error } = await client
        .from('jobs')
        .update({ locked_at: null, locked_by: null, updated_at: new Date().toISOString(), ...changes })
        .eq('id', job.id)
        .eq('locked_by', workerId);
    if (error) throw new Error(`Email job could not be updated: ${error.message}`);
}

/** Sends waiting emails until the queue is empty or a limit is reached. */
export async function runEmailQueue(
    client: SupabaseClient,
    { maxJobs = 100, deadline = Date.now() + 60_000 }: { maxJobs?: number; deadline?: number } = {},
): Promise<EmailRunSummary> {
    const summary: EmailRunSummary = {
        configured: emailProvider() !== null,
        sent: 0, skipped: 0, retried: 0, failed: 0, expired: 0,
        limitReached: false,
        providerError: null,
    };

    const { data: expired, error: expireError } = await client
        .from('jobs')
        .update({ status: 'skipped', error_log: 'Too old to send.', updated_at: new Date().toISOString() })
        .eq('name', EMAIL_QUEUE)
        .eq('status', 'pending')
        .lt('run_at', new Date(Date.now() - NOTICE_MAX_AGE_DAYS * 86_400_000).toISOString())
        .select('id');
    if (expireError) throw new Error(`Old notices could not be dropped: ${expireError.message}`);
    summary.expired = expired?.length ?? 0;

    // Without a provider the notices stay in the queue, untouched.
    if (!summary.configured) return summary;

    const { count, error: countError } = await client
        .from('jobs')
        .select('id', { count: 'exact', head: true })
        .eq('name', EMAIL_QUEUE)
        .eq('status', 'completed')
        .gte('updated_at', new Date(Date.now() - 86_400_000).toISOString());
    if (countError) throw new Error(`Sent emails could not be counted: ${countError.message}`);
    let allowance = emailDailyLimit() - (count ?? 0);

    const workerId = crypto.randomUUID();
    for (let handled = 0; handled < maxJobs && Date.now() < deadline; handled++) {
        if (allowance <= 0) {
            summary.limitReached = true;
            break;
        }
        const { data, error } = await client.rpc('next_job', { queue_name: EMAIL_QUEUE, worker_id: workerId });
        if (error) throw new Error(`Email queue could not be read: ${error.message}`);
        const job = (data as Job[] | null)?.[0];
        if (!job) break;

        const notice = job.payload as unknown as EmailJobPayload;
        let failure: { reason: 'retry' | 'rejected' | 'provider'; error: string } | null = null;
        try {
            if (await optedOut(client, notice)) {
                await settle(client, job, workerId, { status: 'skipped', error_log: 'The recipient turned these emails off.' });
                summary.skipped++;
                continue;
            }
            const html = render(notice);
            if (html === null) {
                failure = { reason: 'rejected', error: `Unknown email type: ${notice.type}` };
            } else {
                const result = await sendEmail({
                    to: notice.to, subject: notice.subject, html,
                    // A manual retry of a failed notice starts a new key.
                    idempotencyKey: `${job.id}:${job.created_at}`,
                });
                if (!result.ok) failure = result;
            }
        } catch (cause) {
            failure = { reason: 'retry', error: cause instanceof Error ? cause.message : 'Unknown error' };
        }

        if (!failure) {
            await settle(client, job, workerId, { status: 'completed', error_log: null });
            summary.sent++;
            allowance--;
        } else if (failure.reason === 'provider') {
            // Not this notice's fault, so its attempt is given back.
            await settle(client, job, workerId, {
                status: 'pending', attempts: job.attempts - 1, error_log: failure.error,
            });
            summary.providerError = failure.error;
            break;
        } else if (failure.reason === 'rejected' || job.attempts >= job.max_attempts) {
            await settle(client, job, workerId, { status: 'failed', error_log: failure.error });
            summary.failed++;
        } else {
            const delay = RETRY_DELAYS_MINUTES[Math.min(job.attempts, RETRY_DELAYS_MINUTES.length) - 1];
            await settle(client, job, workerId, {
                status: 'pending', error_log: failure.error,
                run_at: new Date(Date.now() + delay * 60_000).toISOString(),
            });
            summary.retried++;
        }
    }

    // One stable message each, so repeats group into one saved error and one alert.
    if (summary.providerError) {
        captureException(new Error(`Emails cannot be sent: ${summary.providerError}`), { context: 'emailQueue.provider' });
    }
    if (summary.failed > 0) {
        captureException(new Error('An email could not be delivered'), {
            context: 'emailQueue.failed', failed: summary.failed,
        });
    }
    return summary;
}

/** Sends what was just queued once the response has gone out. The schedule picks up anything left. */
export function sendQueuedEmailsSoon(): void {
    try {
        after(async () => {
            try {
                await runEmailQueue(getServiceRoleClient(), { maxJobs: 5, deadline: Date.now() + 30_000 });
            } catch (error) {
                captureException(error, { context: 'emailQueue.afterResponse' });
            }
        });
    } catch {
        // Outside a request there is no "after"; the schedule sends it.
    }
}
