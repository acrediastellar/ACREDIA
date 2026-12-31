import { SupabaseClient } from '@supabase/supabase-js';

export interface Job {
    id: string;
    name: string;
    payload: Record<string, unknown>;
    status: 'pending' | 'processing' | 'completed' | 'failed' | 'skipped';
    attempts: number;
    max_attempts: number;
    run_at: string;
    locked_at: string | null;
    locked_by: string | null;
    error_log: string | null;
    idempotency_key: string | null;
    created_at: string;
    updated_at: string;
}

/**
 * Enqueue a new background job.
 * If a unique idempotencyKey is provided and conflicts with an existing job,
 * this function will gracefully ignore the insert and return the existing job.
 */
export async function enqueueJob(
    client: SupabaseClient,
    name: string,
    payload: Record<string, unknown>,
    options?: {
        idempotencyKey?: string;
        runAt?: Date;
        maxAttempts?: number;
    }
): Promise<{ success: boolean; job?: Job; error?: string }> {
    const data = {
        name,
        payload,
        status: 'pending',
        idempotency_key: options?.idempotencyKey || null,
        run_at: options?.runAt ? options.runAt.toISOString() : new Date().toISOString(),
        max_attempts: options?.maxAttempts !== undefined ? options.maxAttempts : 3,
    };

    const { data: inserted, error } = await client
        .from('jobs')
        .insert([data])
        .select()
        .maybeSingle();

    if (error) {
        // Unique constraint violation code is 23505
        if (error.code === '23505' && options?.idempotencyKey) {
            const { data: existing } = await client
                .from('jobs')
                .select('*')
                .eq('idempotency_key', options.idempotencyKey)
                .maybeSingle();
            return { success: true, job: existing as Job };
        }
        return { success: false, error: error.message };
    }

    return { success: true, job: inserted as Job };
}
