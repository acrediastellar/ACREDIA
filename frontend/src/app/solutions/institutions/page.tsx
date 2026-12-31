import {
    Award,
    CheckCircle2,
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

const sampleClass = [
    { name: 'Sample Graduate A', award: 'Bachelor of Science' },
    { name: 'Sample Graduate B', award: 'Bachelor of Science' },
    { name: 'Sample Graduate C', award: 'Master of Education' },
    { name: 'Sample Graduate D', award: 'Diploma in Nursing' },
];

/** A class being issued, row by row. Sample data. */
function IssueVisual() {
    return (
        <div className="mx-auto w-full max-w-lg rounded-2xl bg-white p-5 text-foreground shadow-xl sm:p-7 lg:mr-0">
            <div className="flex items-baseline justify-between gap-4">
                <p className="font-semibold">Class of 2026</p>
                <p className="text-sm text-muted-foreground">Sample data</p>
            </div>
            <ul className="mt-4 divide-y divide-border">
                {sampleClass.map((row, i) => (
                    <li key={row.name} className="flex items-center justify-between gap-4 py-3.5">
                        <div className="min-w-0">
                            <p className="truncate text-sm font-medium">{row.name}</p>
                            <p className="truncate text-sm text-muted-foreground">{row.award}</p>
                        </div>
                        <span
                            className="row-in inline-flex shrink-0 items-center gap-1.5 text-sm font-medium text-success"
                            style={{ animationDelay: `${600 + i * 350}ms` }}
                        >
                            <CheckCircle2 className="h-4 w-4" />
                            Issued
                        </span>
                    </li>
                ))}
            </ul>
            <p
                className="row-in mt-4 rounded-xl bg-secondary px-4 py-3 text-sm text-foreground"
                style={{ animationDelay: '2100ms' }}
            >
                4 credentials approved with one signature
            </p>
        </div>
    );
}

export default function InstitutionsSolutionPage() {
    return (
        <SolutionPage
            title="Issue credentials that prove themselves"
            description="Your graduates share a link, and employers check it without calling you. Fewer requests for your staff, and an edited copy never passes as genuine."
            visual={<IssueVisual />}
            featuresTitle="From one certificate to a whole graduating class"
            stepsTitle="Start issuing in three steps"
            benefitsTitle="What changes for your institution"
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
