import { api } from './client/apiClient';
import type { InstitutionStudent } from './institutionStudent';

export const MAX_LOOKUP_ROWS = 500;

/** A student from the institution's list that a credential is issued to. */
export type CredentialStudent = Pick<InstitutionStudent, 'id' | 'name' | 'email' | 'walletAddress'>;

export type StudentLookupResult = { student: CredentialStudent } | { error: string };

/** Finds students on the institution's own list, in the order asked. */
export async function lookUpStudents(
    wanted: Array<{ email?: string; studentRef?: string }>,
): Promise<StudentLookupResult[]> {
    const results: StudentLookupResult[] = [];
    for (let i = 0; i < wanted.length; i += MAX_LOOKUP_ROWS) {
        const response = await api.post<{ results: StudentLookupResult[] }>(
            '/api/institution/students/lookup',
            { students: wanted.slice(i, i + MAX_LOOKUP_ROWS) },
        );
        results.push(...response.results);
    }
    return results;
}
