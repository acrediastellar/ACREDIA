import { getRuntimeConfig } from './runtimeConfig';

// Sensitive keys that must be scrubbed from logs/payloads
const SENSITIVE_KEYS = [
    'secret', 'password', 'token', 'authorization', 'private_key', 'key', 'seed', 'jwt', 'email', 'address'
];

/**
 * Recursively scrubs sensitive keys and values from objects before logging
 */
export function scrubSensitiveData(data: unknown): unknown {
    if (!data) return data;
    if (typeof data !== 'object') return data;
    if (Array.isArray(data)) {
        return data.map(scrubSensitiveData);
    }
    const cleanData: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
        if (SENSITIVE_KEYS.some(k => key.toLowerCase().includes(k))) {
            cleanData[key] = '[SCRUBBED]';
        } else if (typeof value === 'object') {
            cleanData[key] = scrubSensitiveData(value);
        } else if (typeof value === 'string' && (value.toLowerCase().startsWith('bearer ') || value.length > 80)) {
            // Also scrub long strings that look like tokens, signatures, or keys
            cleanData[key] = '[SCRUBBED]';
        } else {
            cleanData[key] = value;
        }
    }
    return cleanData;
}

export function isDebugLoggingEnabled(): boolean {
    try {
        const config = getRuntimeConfig();
        return process.env.NODE_ENV !== 'production' && config.debug.enableLogs;
    } catch {
        return false;
    }
}

export function debugLog(...args: unknown[]) {
    if (isDebugLoggingEnabled()) {
        const cleanArgs = args.map(scrubSensitiveData);
        console.log(...cleanArgs);
    }
}

export function debugWarn(...args: unknown[]) {
    if (isDebugLoggingEnabled()) {
        const cleanArgs = args.map(scrubSensitiveData);
        console.warn(...cleanArgs);
    }
}

export function structuredLog(
    level: 'INFO' | 'WARN' | 'ERROR',
    message: string,
    requestId: string,
    context?: Record<string, unknown>
) {
    try {
        const cleanContext = scrubSensitiveData(context);
        const logPayload = {
            timestamp: new Date().toISOString(),
            level,
            requestId,
            message,
            context: cleanContext,
        };

        if (level === 'ERROR') {
            console.error(JSON.stringify(logPayload));
        } else if (level === 'WARN') {
            console.warn(JSON.stringify(logPayload));
        } else {
            console.info(JSON.stringify(logPayload));
        }
    } catch (e) {
        console.error('Error in structuredLog:', e);
    }
}

function getObservabilityIngestUrl(): string | undefined {
    return process.env.NEXT_PUBLIC_OBSERVABILITY_INGEST_URL || process.env.OBSERVABILITY_INGEST_URL;
}

function sendObservabilityEvent(payload: Record<string, unknown>) {
    const ingestUrl = getObservabilityIngestUrl();
    if (!ingestUrl) return;

    try {
        const body = JSON.stringify(scrubSensitiveData(payload));
        if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
            navigator.sendBeacon(ingestUrl, new Blob([body], { type: 'application/json' }));
            return;
        }

        void fetch(ingestUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body,
            keepalive: true,
        });
    } catch (e) {
        console.error('Error in sendObservabilityEvent:', e);
    }
}

export function recordMetric(
    name: string,
    value: number,
    context?: Record<string, unknown>
) {
    const payload = {
        timestamp: new Date().toISOString(),
        level: 'INFO',
        event: 'metric',
        metric: name,
        value,
        context: scrubSensitiveData(context),
    };

    console.info(JSON.stringify(payload));
    sendObservabilityEvent(payload);
}

export interface CapturedError {
    message: string;
    stack?: string;
    context?: Record<string, unknown>;
}

// On globalThis because the server bundles this module more than once, and
// every copy must reach the sink that `instrumentation.ts` registers.
const SINK = Symbol.for('acredia.errorSink');
type SinkHolder = { [SINK]?: (captured: CapturedError) => void };

/** Where captured errors are also sent. The server saves them; a browser has none. */
export function setErrorSink(sink: ((captured: CapturedError) => void) | undefined) {
    (globalThis as SinkHolder)[SINK] = sink;
}

/** Supabase reports failures as plain objects with a `message`. */
function errorText(error: unknown): string {
    const message = (error as { message?: unknown } | null | undefined)?.message;
    return typeof message === 'string' ? message : String(error);
}

export function captureException(error: unknown, context?: Record<string, unknown>) {
    try {
        const cleanContext = scrubSensitiveData(context);
        const errorMessage = errorText(error);
        const errorStack = error instanceof Error ? error.stack : undefined;

        const payload = {
            timestamp: new Date().toISOString(),
            level: 'FATAL',
            event: 'exception',
            message: errorMessage,
            stack: errorStack,
            context: cleanContext,
        };

        console.error(JSON.stringify(payload));
        sendObservabilityEvent(payload);
        (globalThis as SinkHolder)[SINK]?.({
            message: errorMessage,
            stack: errorStack,
            context: cleanContext as Record<string, unknown> | undefined,
        });
    } catch (e) {
        console.error('Error in captureException:', e);
    }
}
