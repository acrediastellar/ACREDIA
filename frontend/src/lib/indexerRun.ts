import type { rpc } from '@stellar/stellar-sdk';
import type { SupabaseClient } from '@supabase/supabase-js';
import { captureException } from './debug';
import { processEvent, UnrecordableEventError } from './indexerEvent';

/**
 * One pass of the indexer: copies the contract's events since the last pass
 * into the database, then returns. Every write is safe to repeat, so a pass
 * that stops early is continued by the next one (ADR 0014).
 */

/** The most ledgers one getEvents call looks through. */
const WINDOW_LEDGERS = 10_000;
const PAGE_SIZE = 1000;
/** The oldest ledger moves on while we read, so start a little after it. */
const RETENTION_MARGIN_LEDGERS = 20;

export interface IndexerRunSummary {
    fromLedger: number;
    toLedger: number;
    latestLedger: number;
    events: number;
    /** Events that can never be recorded; each one is reported. */
    unrecordable: number;
    /** Ledgers the network had already forgotten, so their events were missed. */
    missedLedgers: number;
    caughtUp: boolean;
}

type EventServer = Pick<rpc.Server, 'getHealth' | 'getEvents'>;

/** The database refused the values themselves (classes 22 and 23), or the event could not be decoded. */
function isUnrecordable(error: unknown): boolean {
    if (error instanceof UnrecordableEventError || error instanceof TypeError || error instanceof RangeError) return true;
    const code = (error as { code?: unknown } | null)?.code;
    return typeof code === 'string' && /^2[23][0-9A-Z]{3}$/.test(code);
}

export async function runIndexer({
    server, supabase, contractId, deadline,
}: {
    server: EventServer;
    supabase: SupabaseClient;
    contractId: string;
    deadline: number;
}): Promise<IndexerRunSummary> {
    const { latestLedger, oldestLedger } = await server.getHealth();
    const oldestReadable = Math.min(oldestLedger + RETENTION_MARGIN_LEDGERS, latestLedger);

    const { data: state, error: stateError } = await supabase
        .from('indexer_state').select('last_ledger').eq('id', 'main').maybeSingle();
    if (stateError) throw new Error(`Indexer position could not be read: ${stateError.message}`);

    // The first pass (no position, or the 0 the database starts with) reads as
    // far back as the network remembers.
    const wanted = Number(state?.last_ledger) > 0 ? Number(state?.last_ledger) + 1 : oldestReadable;
    const start = Math.max(wanted, oldestReadable);
    const missedLedgers = start - wanted;

    const summary: IndexerRunSummary = {
        fromLedger: start, toLedger: start - 1, latestLedger,
        events: 0, unrecordable: 0, missedLedgers, caughtUp: start > latestLedger,
    };
    if (missedLedgers > 0) {
        captureException(new Error('The indexer was stopped for too long and missed blockchain history'), {
            context: 'indexer.gap', missedLedgers,
        });
    }

    const filters = [{ type: 'contract' as const, contractIds: [contractId] }];

    while (summary.toLedger < latestLedger && Date.now() < deadline) {
        const from = summary.toLedger + 1;
        const to = Math.min(from + WINDOW_LEDGERS - 1, latestLedger);

        let cursor: string | undefined;
        for (;;) {
            const page = await server.getEvents(
                cursor
                    ? { filters, limit: PAGE_SIZE, cursor }
                    // endLedger is not included in the range.
                    : { filters, limit: PAGE_SIZE, startLedger: from, endLedger: to + 1 },
            );
            // Paging by cursor can run past this window; the next one reads those.
            const inWindow = page.events.filter((event) => Number(event.ledger) <= to);
            for (const event of inWindow) {
                try {
                    await processEvent(event, supabase);
                } catch (error) {
                    if (!isUnrecordable(error)) throw error;
                    summary.unrecordable++;
                    captureException(new Error('A blockchain event could not be recorded'), {
                        context: 'indexer.event', ledger: event.ledger,
                        reason: error instanceof Error ? error.message : 'Rejected by the database',
                    });
                }
                summary.events++;
            }
            if (page.events.length < PAGE_SIZE || inWindow.length < page.events.length) break;
            if (!page.cursor || page.cursor === cursor) throw new Error('Blockchain event paging did not advance');
            cursor = page.cursor;
        }

        const { error } = await supabase.from('indexer_state').upsert(
            { id: 'main', last_ledger: to, updated_at: new Date().toISOString() },
            { onConflict: 'id' },
        );
        if (error) throw new Error(`Indexer position could not be saved: ${error.message}`);
        summary.toLedger = to;
    }

    summary.caughtUp = summary.toLedger >= latestLedger;
    return summary;
}
