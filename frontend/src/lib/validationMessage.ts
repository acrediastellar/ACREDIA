import type { ZodError } from 'zod';

/** The first validation problem in words, for an API error the UI shows as is. */
export function validationMessage(error: ZodError, fallback = 'Please check the form and try again.'): string {
    return error.issues[0]?.message ?? fallback;
}
