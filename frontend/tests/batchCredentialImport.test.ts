import { describe, expect, it } from 'vitest';
import {
    buildCsvTemplateString,
    chunkRows,
    CSV_TEMPLATE_COLUMNS,
    KNOWN_CREDENTIAL_TYPES,
    parseCredentialCsv,
    validateCsvRow,
    validateCsvRows,
    withStudents,
    type CsvCredentialRow,
} from '../src/lib/batchCredentialImport';

const validRow: CsvCredentialRow = {
    rowNumber: 1,
    studentEmail: 'jane@example.edu',
    student: { id: 'stu-1', name: 'Jane Doe', email: 'jane@example.edu', walletAddress: null },
    credentialType: 'diploma',
    degree: 'Bachelor of Science',
    major: 'Computer Science',
    gpa: '3.8',
    issueDate: '2025-01-01',
    evidenceUrl: 'https://example.edu/evidence.pdf',
};

function toCsvText(header: string[], rows: string[][]): string {
    const escape = (v: string) => `"${v.replace(/"/g, '""')}"`;
    return [header.join(','), ...rows.map((row) => row.map(escape).join(','))].join('\n');
}

describe('parseCredentialCsv', () => {
    it('parses a valid CSV into rows with 1-based row numbers', () => {
        const text = toCsvText(
            [...CSV_TEMPLATE_COLUMNS],
            [
                ['jane@example.edu', '', 'diploma', 'BSc', 'CS', '3.8', '2025-01-01', '', ''],
                ['', 'ENR-2', 'certificate', 'Cert', '', '', '2025-02-01', '', '2099-12-31'],
            ],
        );

        const { rows, parseErrors } = parseCredentialCsv(text);
        expect(parseErrors).toEqual([]);
        expect(rows).toHaveLength(2);
        expect(rows[0].rowNumber).toBe(1);
        expect(rows[1].rowNumber).toBe(2);
        expect(rows[0].studentEmail).toBe('jane@example.edu');
        expect(rows[1].studentEmail).toBeUndefined();
        expect(rows[1].studentId).toBe('ENR-2');
        // expiresAt is optional: empty means the credential never expires.
        expect(rows[0].expiresAt).toBeUndefined();
        expect(rows[1].expiresAt).toBe('2099-12-31');
    });

    it('validates an optional expiry date: future accepted, past or malformed rejected', () => {
        expect(validateCsvRow({ ...validRow, expiresAt: '2099-12-31' })).toEqual([]);
        expect(validateCsvRow({ ...validRow, expiresAt: '2000-01-01' })).toContain(
            'Expiry date cannot be in the past',
        );
        expect(validateCsvRow({ ...validRow, expiresAt: '31/12/2099' })).toContain(
            'Enter a valid expiry date (YYYY-MM-DD)',
        );
    });

    it('reports missing required columns instead of guessing', () => {
        const text = toCsvText(['studentName', 'degree'], [['Jane Doe', 'BSc']]);
        const { rows, parseErrors } = parseCredentialCsv(text);

        expect(rows).toEqual([]);
        expect(parseErrors.some((e) => e.includes('Missing required column'))).toBe(true);
        expect(parseErrors.some((e) => e.includes('studentEmail or studentId'))).toBe(true);
    });

    it('returns no rows for an empty (header-only) file without erroring', () => {
        const text = toCsvText([...CSV_TEMPLATE_COLUMNS], []);
        const { rows, parseErrors } = parseCredentialCsv(text);
        expect(rows).toEqual([]);
        expect(parseErrors).toEqual([]);
    });

    it('lowercases credentialType and trims whitespace on every field', () => {
        const text = toCsvText(
            [...CSV_TEMPLATE_COLUMNS],
            [[' jane@example.edu ', '', ' DIPLOMA ', ' BSc ', '', '', '2025-01-01', '']],
        );
        const { rows } = parseCredentialCsv(text);
        expect(rows[0].studentEmail).toBe('jane@example.edu');
        expect(rows[0].credentialType).toBe('diploma');
        expect(rows[0].degree).toBe('BSc');
    });
});

describe('validateCsvRow', () => {
    it('accepts a fully valid row', () => {
        expect(validateCsvRow(validRow)).toEqual([]);
    });

    it('reuses the shared field validation, and needs a student from the list', () => {
        const errors = validateCsvRow({
            ...validRow,
            student: undefined,
            studentError: 'No student on your list has the email x@y.z.',
            degree: '',
            issueDate: '2999-01-01',
        });

        expect(errors[0]).toBe('No student on your list has the email x@y.z.');
        expect(errors).toContain('Enter the degree or award name');
        expect(errors).toContain('Issue date cannot be in the future');
    });

    it('rejects a credentialType outside the known set', () => {
        const errors = validateCsvRow({ ...validRow, credentialType: 'phd' });
        expect(errors.some((e) => e.includes('Unknown credential type "phd"'))).toBe(true);
        for (const type of KNOWN_CREDENTIAL_TYPES) {
            expect(errors.find((e) => e.includes('Unknown credential type'))).toContain(type);
        }
    });

    it('rejects a malformed evidence URL but allows an empty one', () => {
        expect(validateCsvRow({ ...validRow, evidenceUrl: 'not-a-url' })).toContain(
            'Evidence URL must start with http://, https://, or ipfs://.',
        );
        expect(validateCsvRow({ ...validRow, evidenceUrl: undefined })).toEqual([]);
        expect(validateCsvRow({ ...validRow, evidenceUrl: 'ipfs://bafy123' })).toEqual([]);
    });

    it('rejects an out-of-range GPA', () => {
        expect(validateCsvRow({ ...validRow, gpa: '11' })).toContain('Enter a GPA between 0 and 10');
    });
});

describe('validateCsvRows', () => {
    it('pairs each row with its own error list', () => {
        const results = validateCsvRows([validRow, { ...validRow, rowNumber: 2, degree: '' }]);
        expect(results).toHaveLength(2);
        expect(results[0].errors).toEqual([]);
        expect(results[1].errors).toContain('Enter the degree or award name');
    });
});

describe('chunkRows', () => {
    it('splits rows into exact-size chunks', () => {
        const rows = Array.from({ length: 20 }, (_, i) => i);
        expect(chunkRows(rows, 5)).toEqual([
            [0, 1, 2, 3, 4],
            [5, 6, 7, 8, 9],
            [10, 11, 12, 13, 14],
            [15, 16, 17, 18, 19],
        ]);
    });

    it('leaves a remainder chunk when not evenly divisible', () => {
        const rows = Array.from({ length: 22 }, (_, i) => i);
        const chunks = chunkRows(rows, 5);
        expect(chunks).toHaveLength(5);
        expect(chunks[4]).toEqual([20, 21]);
    });

    it('returns an empty array for no rows', () => {
        expect(chunkRows([], 5)).toEqual([]);
    });

    it('rejects a non-positive chunk size', () => {
        expect(() => chunkRows([1, 2], 0)).toThrow();
    });
});

describe('buildCsvTemplateString', () => {
    it('produces a header matching CSV_TEMPLATE_COLUMNS in order plus one example row', () => {
        const template = buildCsvTemplateString();
        const [header, ...rest] = template.trim().split('\n');
        expect(header).toBe(CSV_TEMPLATE_COLUMNS.join(','));
        expect(rest).toHaveLength(1);
    });

    it('produces an example row that itself parses and validates cleanly', () => {
        const { rows, parseErrors } = parseCredentialCsv(buildCsvTemplateString());
        expect(parseErrors).toEqual([]);
        expect(rows).toHaveLength(1);
        const [found] = withStudents(rows, [{ student: validRow.student! }]);
        expect(validateCsvRow(found)).toEqual([]);
    });
});

describe('withStudents', () => {
    it('gives each row its own student or the reason there is none', () => {
        const rows = [validRow, { ...validRow, rowNumber: 2 }, { ...validRow, rowNumber: 3 }].map((row) => ({
            ...row,
            student: undefined,
        }));
        const [first, second, third] = withStudents(rows, [{ student: validRow.student! }, { error: 'Not listed.' }]);

        expect(validateCsvRow(first)).toEqual([]);
        expect(validateCsvRow(second)).toEqual(['Not listed.']);
        // An answer that is missing altogether must never pass as valid.
        expect(validateCsvRow(third)).toHaveLength(1);
    });
});
