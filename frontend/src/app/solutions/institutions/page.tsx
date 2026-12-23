import {
    Award,
    Building2,
    Database,
    FileCheck2,
    KeyRound,
    RefreshCw,
    ShieldCheck,
    TrendingDown,
    Upload,
    Zap,
} from 'lucide-react';
import { SolutionPage } from '@/components/marketing/SolutionPage';

export default function InstitutionsSolutionPage() {
    return (
        <SolutionPage
            eyebrow="For institutions"
            eyebrowIcon={Building2}
            title="Streamline credential"
            titleHighlight="issuance and management."
            description="Issue credentials that employers can check for themselves. Fewer verification requests for your staff, and no way to pass off an edited copy as genuine."
            primaryCta={{ label: 'Request access', href: '/contact?role=institution' }}
            features={[
                {
                    icon: Upload,
                    title: 'Fast issuance',
                    description:
                        'Fill in one form, or import a whole class from a spreadsheet.',
                },
                {
                    icon: Zap,
                    title: 'Recorded on Stellar',
                    description:
                        'You approve each credential, or a batch of up to 20, with one signature from your wallet.',
                },
                {
                    icon: Database,
                    title: 'Private document storage',
                    description:
                        'Documents stay in private storage. Only their fingerprint is public.',
                },
                {
                    icon: ShieldCheck,
                    title: 'Instant verification',
                    description:
                        'Anyone can check a credential you issued from a link or QR code, without an account.',
                },
                {
                    icon: KeyRound,
                    title: 'Access control',
                    description:
                        'Invite colleagues and choose who can issue and who can only view.',
                },
                {
                    icon: RefreshCw,
                    title: 'Revocation',
                    description:
                        'Revoke a credential issued by mistake. Verifiers see it within a minute.',
                },
            ]}
            steps={[
                {
                    title: 'Ask for access',
                    description:
                        'Contact us. We check your institution, send you an invitation, and give your wallet issuing rights.',
                },
                {
                    title: 'Issue credentials',
                    description:
                        'Enter the details, attach the document, and approve it with your wallet.',
                },
                {
                    title: 'Manage them',
                    description:
                        'See everything you have issued, and revoke when you need to, from one dashboard.',
                },
            ]}
            benefits={[
                {
                    icon: ShieldCheck,
                    title: 'Prevent credential fraud',
                    description:
                        'A forged or edited certificate does not match the public record, so checking it exposes it.',
                },
                {
                    icon: TrendingDown,
                    title: 'Save staff time',
                    description:
                        'Employers check credentials themselves instead of writing to your registrar.',
                },
                {
                    icon: Award,
                    title: 'Strengthen your reputation',
                    description:
                        'Your name appears in the public registry of verified issuers.',
                },
                {
                    icon: FileCheck2,
                    title: 'A clear record',
                    description:
                        'Every credential issued or revoked is recorded on the blockchain with its date.',
                },
            ]}
            ctaTitle="Modernize how you issue credentials"
            ctaDescription="Tell us about your institution and we will help you set up and issue your first credential."
        />
    );
}
