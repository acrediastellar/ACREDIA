'use client';

import { InstitutionConsolePage } from '@/components/console/InstitutionConsolePage';
import { CredentialUploadForm } from '@/components/institution/CredentialUploadForm';
import { ProtectedRoute } from '@/contexts/AuthContext';

/** Issue a single credential — /dashboard/issue (formerly the "Issue credential" tab). */
function IssueCredentialContent() {
    return (
        <InstitutionConsolePage
            title="Issue credential"
            subtitle="Issue one credential with its document"
            requireVerified
            walletPrompt="Connect the Stellar wallet your institution issues with. You approve each credential in it."
        >
            {(profile) => (
                <CredentialUploadForm
                    institutionId={profile.institutionId}
                    institutionName={profile.institutionName}
                    institutionWallet={profile.institutionWallet}
                />
            )}
        </InstitutionConsolePage>
    );
}

export default function IssueCredentialPage() {
    return (
        <ProtectedRoute allowedRoles={['institution']}>
            <IssueCredentialContent />
        </ProtectedRoute>
    );
}
