import { isValidAddress as defaultIsValidAddress } from './utils';

export interface CredentialValidationSubject {
    name: string;
    marks: string;
    maxMarks: string;
    grade?: string;
}

export interface CredentialValidationFile {
    type: string;
    size: number;
}

export interface CredentialValidationInput {
    studentName: string;
    studentWallet: string;
    credentialType: string;
    degree: string;
    gpa?: string;
    issueDate: string;
    expiresAt?: string;
    subjects: CredentialValidationSubject[];
    file: CredentialValidationFile | null;
}

const allowedFileTypes = ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png'];
const maxFileSize = 10 * 1024 * 1024;
const gradePattern = /^[A-Za-z0-9+\-. ]+$/;

export interface CommonCredentialFields {
    studentName: string;
    studentWallet: string;
    credentialType: string;
    degree: string;
    gpa?: string;
    issueDate: string;
    /** Optional `YYYY-MM-DD`: the credential is valid through this date (UTC). */
    expiresAt?: string;
}

export function parseIssueDate(value: string): Date | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) {
        return null;
    }

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(year, month - 1, day);

    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
        return null;
    }

    return date;
}

/** Today as `YYYY-MM-DD` on the user's own calendar (UTC can already be tomorrow). */
export function todayIsoDate(now = new Date()): string {
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * An issue date for display. `new Date('2026-01-05')` is midnight UTC, which is
 * still 4 January in the Americas, so a date-only value is read as a calendar date.
 */
export function formatIssueDate(value: string | null | undefined): string {
    if (!value) return 'Unknown date';
    const date = parseIssueDate(value) ?? new Date(value);
    if (Number.isNaN(date.getTime())) return 'Unknown date';
    return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

/**
 * The on-chain `expires_at` (Unix seconds) for an expiry date `YYYY-MM-DD`.
 *
 * A credential is valid *through* its expiry date, in UTC, so it expires at
 * midnight UTC at the start of the following day. Returns null for an
 * invalid date.
 */
export function expiryDateToTimestamp(value: string): number | null {
    const date = parseIssueDate(value);
    if (!date) {
        return null;
    }
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate() + 1) / 1000;
}

/**
 * Field checks shared by the single-issuance form and the CSV batch
 * importer (student/wallet/type/degree/date/gpa). File and subjects checks
 * are single-issuance-only (batch import is metadata-only, no per-row file
 * upload) and stay in validateCredentialDraft below.
 */
export function validateCommonCredentialFields(
    input: CommonCredentialFields,
    isWalletAddressValid = defaultIsValidAddress,
): string[] {
    const errors: string[] = [];

    if (!input.studentName.trim()) {
        errors.push('Enter the student’s name');
    }

    if (!input.studentWallet.trim() || !isWalletAddressValid(input.studentWallet.trim())) {
        errors.push('Enter a valid student wallet address. It starts with G and has 56 characters.');
    }

    if (!input.credentialType.trim()) {
        errors.push('Select a credential type');
    }

    if (!input.degree.trim()) {
        errors.push('Enter the degree or award name');
    }

    const issueDate = parseIssueDate(input.issueDate);
    if (!issueDate) {
        errors.push('Enter a valid issue date');
    } else if (issueDate > new Date()) {
        errors.push('Issue date cannot be in the future');
    }

    if (input.gpa?.trim()) {
        const gpa = Number(input.gpa);
        if (!Number.isFinite(gpa) || gpa < 0 || gpa > 10) {
            errors.push('Enter a GPA between 0 and 10');
        }
    }

    const expiry = input.expiresAt?.trim();
    if (expiry) {
        const expiresAt = expiryDateToTimestamp(expiry);
        if (expiresAt === null) {
            errors.push('Enter a valid expiry date (YYYY-MM-DD)');
        } else if (expiresAt * 1000 <= Date.now()) {
            // The contract rejects an expiry that is not in the future.
            errors.push('Expiry date cannot be in the past');
        } else if (issueDate && expiry < input.issueDate.trim()) {
            errors.push('Expiry date cannot be before the issue date');
        }
    }

    return errors;
}

export function validateCredentialDraft(
    input: CredentialValidationInput,
    isWalletAddressValid = defaultIsValidAddress,
): string[] {
    const errors: string[] = [...validateCommonCredentialFields(input, isWalletAddressValid)];

    if (!input.file) {
        errors.push('Choose the credential document to upload');
    } else {
        if (!allowedFileTypes.includes(input.file.type)) {
            errors.push('The document must be a PDF, JPG or PNG file');
        }

        if (input.file.size > maxFileSize) {
            errors.push('The document must be 10 MB or smaller');
        }
    }

    input.subjects.forEach((subject, index) => {
        const label = `Subject ${index + 1}`;
        const hasAnyValue =
            subject.name.trim() ||
            subject.marks.trim() ||
            subject.maxMarks.trim() ||
            subject.grade?.trim();

        if (!hasAnyValue) {
            return;
        }

        if (!subject.name.trim()) {
            errors.push(`${label}: enter the subject name`);
        }

        const marks = Number(subject.marks);
        const maxMarks = Number(subject.maxMarks);

        if (!Number.isFinite(marks) || marks < 0) {
            errors.push(`${label}: enter valid marks`);
        }

        if (!Number.isFinite(maxMarks) || maxMarks <= 0) {
            errors.push(`${label}: enter valid maximum marks`);
        }

        if (Number.isFinite(marks) && Number.isFinite(maxMarks) && marks > maxMarks) {
            errors.push(`${label}: marks cannot be higher than the maximum`);
        }

        if (
            subject.grade?.trim() &&
            (!gradePattern.test(subject.grade.trim()) || subject.grade.trim().length > 20)
        ) {
            errors.push(`${label}: enter a valid grade`);
        }
    });

    return errors;
}
