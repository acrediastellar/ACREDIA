const CHUNK = 100;

/**
 * Runs an `.in(...)` query for any number of values. Supabase puts the values
 * in the URL, so one query for a whole imported file would be too long.
 */
export async function selectIn<Row>(
    values: string[],
    query: (chunk: string[]) => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<Row[]> {
    const unique = [...new Set(values)];
    const chunks: string[][] = [];
    for (let i = 0; i < unique.length; i += CHUNK) chunks.push(unique.slice(i, i + CHUNK));

    const results = await Promise.all(chunks.map((chunk) => query(chunk)));
    return results.flatMap(({ data, error }) => {
        if (error) throw error;
        return (data ?? []) as Row[];
    });
}
