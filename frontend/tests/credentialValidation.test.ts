import { describe, expect, it } from 'vitest';
import {
    formatIssueDate,
    todayIsoDate,
    validateCredentialDraft,
    type CredentialValidationInput,
} from '../src/lib/credentialValidation';

const validDraft: CredentialValidationInput = {
    student: { id: 'stu-1' },
    credentialType: 'diploma',
    degree: 'Bachelor of Science',
    gpa: '3.8',
    issueDate: '2025-01-01',
    subjects: [
        {
            name: 'Mathematics',
            marks: '85',
            maxMarks: '100',
            grade: 'A',
        },
    ],
    file: {
        type: 'application/pdf',
        size: 1024,
    },
};

describe('credential validation', () => {
    it('accepts a complete valid draft', () => {
        expect(validateCredentialDraft(validDraft)).toEqual([]);
    });

    it('reports required fields', () => {
        const errors = validateCredentialDraft({
            ...validDraft,
            student: null,
            degree: '',
            file: null,
        });

        expect(errors).toContain('Choose a student');
        expect(errors).toContain('Enter the degree or award name');
        expect(errors).toContain('Choose the credential document to upload');
    });

    it('rejects invalid marks and grades', () => {
        const errors = validateCredentialDraft({
            ...validDraft,
            subjects: [
                {
                    name: 'Science',
                    marks: '120',
                    maxMarks: '100',
                    grade: 'A@',
                },
            ],
        });

        expect(errors).toContain('Subject 1: marks cannot be higher than the maximum');
        expect(errors).toContain('Subject 1: enter a valid grade');
    });

    it('rejects invalid files and future dates', () => {
        const errors = validateCredentialDraft({
            ...validDraft,
            issueDate: '2999-01-01',
            file: {
                type: 'application/zip',
                size: 11 * 1024 * 1024,
            },
        });

        expect(errors).toContain('Issue date cannot be in the future');
        expect(errors).toContain('The document must be a PDF, JPG or PNG file');
        expect(errors).toContain('The document must be 10 MB or smaller');
    });

    it('rejects impossible calendar dates', () => {
        const errors = validateCredentialDraft({
            ...validDraft,
            issueDate: '2025-02-31',
        });

        expect(errors).toContain('Enter a valid issue date');
    });
});

describe('calendar dates', () => {
    it('shows an issue date as the day that was entered, in any time zone', () => {
        const original = process.env.TZ;
        try {
            for (const zone of ['America/Los_Angeles', 'UTC', 'Asia/Kolkata']) {
                process.env.TZ = zone;
                expect(formatIssueDate('2026-01-05')).toBe('Jan 5, 2026');
            }
        } finally {
            if (original === undefined) delete process.env.TZ;
            else process.env.TZ = original;
        }
        expect(formatIssueDate(undefined)).toBe('Unknown date');
        expect(formatIssueDate('nonsense')).toBe('Unknown date');
    });

    it("defaults to the user's own day, not the UTC day", () => {
        expect(todayIsoDate(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
        expect(todayIsoDate(new Date(2026, 0, 5, 0, 30))).toBe('2026-01-05');
    });
});
