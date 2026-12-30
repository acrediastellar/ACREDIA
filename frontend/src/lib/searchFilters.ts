/**
 * Values typed by a user, made safe to place in a PostgREST filter.
 */

/**
 * A quoted `ilike` pattern matching `term` anywhere in a value.
 *
 * PostgREST's `or()` takes one string in which commas and parentheses separate
 * conditions, so an unquoted search term could add conditions of its own.
 */
export function containsPattern(term: string): string {
    // LIKE reads \, % and _ literally after a backslash, and PostgREST's quotes
    // need every backslash and quote escaped once more.
    const escaped: Record<string, string> = {
        '\\': '\\\\\\\\',
        '%': '\\\\%',
        _: '\\\\_',
        '"': '\\"',
    };
    return `"%${term.replace(/[\\%_"]/g, (char) => escaped[char])}%"`;
}

/** `value` when it is a real calendar date (YYYY-MM-DD), otherwise null. */
export function dateParam(value: string | null): string | null {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) ? value : null;
}
