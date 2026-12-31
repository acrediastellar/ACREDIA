import type { Instrumentation } from 'next';
import { captureException } from '@/lib/debug';

/** Runs once when a server instance starts. */
export async function register() {
    // Local development and builds keep errors in the terminal only.
    if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.NODE_ENV !== 'production') return;
    if (process.env.NEXT_PHASE === 'phase-production-build') return;
    const { registerErrorReports } = await import('@/lib/errorReports');
    registerErrorReports();
}

/** Errors no route caught: pages, layouts and server components. */
export const onRequestError: Instrumentation.onRequestError = async (error, _request, context) => {
    captureException(error, { context: `${context.routeType} ${context.routePath}` });
};
