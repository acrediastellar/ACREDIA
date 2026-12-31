import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSupabase } from './helpers/fakeSupabase';

const { processEvent, capture } = vi.hoisted(() => ({ processEvent: vi.fn(), capture: vi.fn() }));
vi.mock('@/lib/indexerEvent', async (original) => ({
    ...(await original<typeof import('@/lib/indexerEvent')>()),
    processEvent,
}));
vi.mock('@/lib/debug', () => ({ captureException: capture }));

import { UnrecordableEventError } from '@/lib/indexerEvent';
import { runIndexer } from '@/lib/indexerRun';

type Request = { startLedger?: number; endLedger?: number; cursor?: string; limit: number };

/** A network holding events at these ledgers, which looks through 10,000 ledgers a call as the real one does. */
function network(ledgers: number[], { latest = 50_000, oldest = 1 } = {}) {
    const getEvents = vi.fn(async (request: Request) => {
        const offset = request.cursor ? Number(request.cursor) : ledgers.findIndex((l) => l >= request.startLedger!);
        const first = request.cursor ? (ledgers[offset - 1] ?? 0) : request.startLedger!;
        const end = Math.min(request.endLedger ?? Infinity, first + 10_000);
        const found = offset < 0 ? [] : ledgers.slice(offset).filter((l) => l < end).slice(0, request.limit);
        return { events: found.map((ledger) => ({ ledger })), cursor: String(offset + found.length) };
    });
    return { getEvents, getHealth: async () => ({ latestLedger: latest, oldestLedger: oldest }) };
}

function run(server: ReturnType<typeof network>, lastLedger: number | null, deadline = Date.now() + 60_000) {
    const tables = { indexer_state: lastLedger === null ? [] : [{ id: 'main', last_ledger: lastLedger }] };
    const fake = createFakeSupabase(tables);
    const saved = () => tables.indexer_state.at(-1)?.last_ledger;
    return {
        saved,
        result: runIndexer({ server: server as never, supabase: fake.client as never, contractId: 'C1', deadline }),
    };
}

const recorded = () => processEvent.mock.calls.map(([event]) => event.ledger);

beforeEach(() => {
    vi.clearAllMocks();
    processEvent.mockResolvedValue(undefined);
});

describe('runIndexer', () => {
    it('reads every ledger since last time, across several windows, exactly once', async () => {
        const ledgers = [101, 10_100, 10_101, 20_100, 20_101, 50_000];
        const pass = run(network([50, 100, ...ledgers]), 100);
        expect(await pass.result).toMatchObject({ events: 6, caughtUp: true, missedLedgers: 0 });
        expect(recorded()).toEqual(ledgers);
        expect(pass.saved()).toBe(50_000);
    });

    it('reads past a full page', async () => {
        const ledgers = Array.from({ length: 2_300 }, (_, i) => 200 + i);
        await run(network(ledgers, { latest: 5_000 }), 100).result;
        expect(recorded()).toEqual(ledgers);
    });

    it.each([null, 0])('starts as far back as the network remembers the first time (position %s)', async (position) => {
        const summary = await run(network([40_100], { oldest: 40_000 }), position).result;
        expect(summary).toMatchObject({ events: 1, missedLedgers: 0 });
        expect(capture).not.toHaveBeenCalled();
    });

    it('reports history that was already gone, and carries on', async () => {
        const summary = await run(network([45_000], { oldest: 40_000 }), 30_000).result;
        expect(summary.missedLedgers).toBeGreaterThan(9_000);
        expect(summary).toMatchObject({ events: 1, caughtUp: true });
        expect(capture).toHaveBeenCalledTimes(1);
    });

    it('reports an event that can never be recorded and records the rest', async () => {
        processEvent.mockRejectedValueOnce(new UnrecordableEventError('missing')).mockRejectedValueOnce({ code: '23514', message: 'check' });
        const pass = run(network([200, 201, 202]), 100);
        expect(await pass.result).toMatchObject({ events: 3, unrecordable: 2, caughtUp: true });
        expect(capture).toHaveBeenCalledTimes(2);
    });

    it('does not move on when the database is unavailable', async () => {
        processEvent.mockRejectedValue({ code: '57P01', message: 'shutting down' });
        const pass = run(network([200]), 100);
        await expect(pass.result).rejects.toMatchObject({ code: '57P01' });
        expect(pass.saved()).toBe(100);
    });

    it('stops at its deadline and keeps its place', async () => {
        const pass = run(network([200]), 100, Date.now() - 1);
        expect(await pass.result).toMatchObject({ events: 0, caughtUp: false });
        expect(pass.saved()).toBe(100);
    });

    it('does nothing when it is already up to date', async () => {
        const server = network([], { latest: 100 });
        expect(await run(server, 100).result).toMatchObject({ events: 0, caughtUp: true });
        expect(server.getEvents).not.toHaveBeenCalled();
    });
});
