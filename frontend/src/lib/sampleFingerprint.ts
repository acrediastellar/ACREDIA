/** The sample credential on the home page, which visitors can alter. */
export interface SampleCredential {
    name: string;
    award: string;
    grade: string;
}

export const SAMPLE_CREDENTIAL: SampleCredential = {
    name: 'Sample Graduate',
    award: 'Bachelor of Science',
    grade: '7.8 out of 10',
};

/**
 * The text whose SHA-256 the demo shows. A simplified stand-in for the real
 * canonical payload (lib/credentialHash.ts), hashed the same way on the
 * server and in the browser.
 */
export function fingerprintText({ name, award, grade }: SampleCredential): string {
    return JSON.stringify([name, award, grade]);
}
