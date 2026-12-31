/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi, beforeEach } from 'vitest';

// Top-level mocks must be declared before any imports of the mocked modules.
vi.mock('@/lib/runtimeConfig', () => ({
    runtimeConfig: {
        supabase: { url: 'https://test.supabase.co', anonKey: 'test-anon-key' },
        isProduction: false,
        stellar: {},
        contracts: {},
        debug: { enableLogs: false },
    },
    serverRuntimeConfig: {
        admin: { emailAllowlist: [] },
        auth: { serviceRoleKey: '' },
        verification: { hashSecret: '' },
        debug: { enableLogs: false },
    },
}));

describe('Background Job Queue client', async () => {
    const { enqueueJob } = await import('@/lib/queue');

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('enqueues a job successfully', async () => {
        const mockJob = {
            id: 'job-1',
            name: 'test_job',
            payload: { value: 123 },
            status: 'pending',
            attempts: 0,
            max_attempts: 3,
            run_at: new Date().toISOString(),
        };

        const mockClient = {
            from: vi.fn().mockReturnValue({
                insert: vi.fn().mockReturnThis(),
                select: vi.fn().mockReturnThis(),
                maybeSingle: vi.fn().mockResolvedValue({ data: mockJob, error: null }),
            }),
        };

        const res = await enqueueJob(mockClient as any, 'test_job', { value: 123 });
        expect(res.success).toBe(true);
        expect(res.job?.name).toBe('test_job');
        expect(res.job?.payload.value).toBe(123);
    });

    it('handles unique constraint violation with idempotency key', async () => {
        const mockExistingJob = {
            id: 'existing-job',
            name: 'test_job',
            payload: { value: 456 },
            status: 'pending',
            attempts: 0,
            max_attempts: 3,
            idempotency_key: 'unique-key',
        };

        const mockClient = {
            from: vi.fn().mockImplementation((table) => {
                if (table === 'jobs') {
                    return {
                        insert: vi.fn().mockReturnThis(),
                        select: vi.fn().mockReturnThis(),
                        // Simulate unique violation error on insert
                        maybeSingle: vi.fn().mockResolvedValue({
                            data: null,
                            error: { code: '23505', message: 'duplicate key value' },
                        }),
                        eq: vi.fn().mockReturnThis(),
                    };
                }
                return {};
            }),
        };

        // Stub find call when unique violation happens
        mockClient.from = vi.fn().mockImplementation(() => {
            return {
                insert: vi.fn().mockReturnThis(),
                select: vi.fn().mockReturnThis(),
                eq: vi.fn().mockReturnThis(),
                maybeSingle: vi.fn().mockImplementation(async () => {
                    // First call is insert (which fails), second call is select existing
                    if (mockClient.from.mock.calls.length === 1) {
                        return { data: null, error: { code: '23505', message: 'duplicate key' } };
                    }
                    return { data: mockExistingJob, error: null };
                }),
            };
        });

        const res = await enqueueJob(mockClient as any, 'test_job', { value: 456 }, {
            idempotencyKey: 'unique-key',
        });

        expect(res.success).toBe(true);
        expect(res.job?.id).toBe('existing-job');
    });
});
