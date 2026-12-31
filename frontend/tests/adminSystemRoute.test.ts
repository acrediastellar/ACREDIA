import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSupabase, type Tables } from './helpers/fakeSupabase';

const m = vi.hoisted(() => ({ client: null as unknown, admin: vi.fn(), soon: vi.fn() }));
vi.mock('@/lib/serverAuth', () => ({ getServiceRoleClient: () => m.client, requireAdminRequest: m.admin }));
vi.mock('@/lib/rateLimit', () => ({ enforceRateLimit: async () => null }));
vi.mock('@/lib/emailQueue', () => ({ EMAIL_QUEUE: 'send_email', sendQueuedEmailsSoon: m.soon }));

import { GET, POST } from '@/app/api/admin/system/route';

const JOB = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const ERROR = 'a'.repeat(32);
let tables: Tables;

const post = (body: unknown) =>
    POST(new NextRequest('http://localhost/api/admin/system', { method: 'POST', body: JSON.stringify(body) }));
const get = () => GET(new NextRequest('http://localhost/api/admin/system'));

beforeEach(() => {
    vi.clearAllMocks();
    m.admin.mockResolvedValue({ ok: true, userId: 'admin' });
    tables = {
        jobs: [
            { id: JOB, name: 'send_email', status: 'failed', attempts: 5, payload: { to: 'ada@uni.test', subject: 'New' }, error_log: 'busy', updated_at: 'x' },
            { id: 'sent', name: 'send_email', status: 'completed', payload: {} },
        ],
        app_errors: [{ fingerprint: ERROR, message: 'Boom', context: { context: 'GET /x' }, occurrences: 3, resolved_at: null }],
    };
    m.client = createFakeSupabase(tables).client;
});

describe('admin system page data', () => {
    it('is for administrators only', async () => {
        m.admin.mockResolvedValue({ ok: false, status: 403, error: 'Forbidden' });
        expect((await get()).status).toBe(403);
        expect((await post({ action: 'retry_email', id: JOB })).status).toBe(403);
        expect(tables.jobs[0].status).toBe('failed');
    });

    it('lists failed emails and open errors', async () => {
        const body = await (await get()).json();
        expect(body.email).toMatchObject({ failed: 1, sent: 1, failures: [{ to: 'ada@uni.test', reason: 'busy' }] });
        expect(body.errors.items).toMatchObject([{ id: ERROR, message: 'Boom', where: 'GET /x', occurrences: 3 }]);
    });

    it('sends a failed email again, once', async () => {
        expect((await post({ action: 'retry_email', id: JOB })).status).toBe(200);
        expect(tables.jobs[0]).toMatchObject({ status: 'pending', attempts: 0 });
        expect(m.soon).toHaveBeenCalledTimes(1);
        expect((await post({ action: 'retry_email', id: JOB })).status).toBe(409);
    });

    it('marks an error as resolved', async () => {
        expect((await post({ action: 'resolve_error', id: ERROR })).status).toBe(200);
        expect((await (await get()).json()).errors.items).toEqual([]);
    });

    it.each([[{ action: 'delete_all', id: JOB }], [{ action: 'retry_email', id: 'x' }], [null]])('refuses %o', async (body) => {
        expect((await post(body)).status).toBe(400);
    });
});
