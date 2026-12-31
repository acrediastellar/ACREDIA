import {
    Award,
    Download,
    Fingerprint,
    Globe2,
    Link2,
    Infinity as InfinityIcon,
    Share2,
    ShieldCheck,
    Smartphone,
    Zap,
} from 'lucide-react';
import { QrMark } from '@/components/marketing/QrMark';
import { SolutionPage } from '@/components/marketing/SolutionPage';
import { getSiteUrl } from '@/lib/siteUrl';

/** A credential being shared by link and QR code. Sample data; the QR code opens the verification page. */
function ShareVisual() {
    return (
        <div className="mx-auto w-full max-w-md rounded-2xl bg-white p-6 text-foreground shadow-xl sm:p-8 lg:mr-0">
            <p className="text-sm text-muted-foreground">Sample credential</p>
            <p className="mt-1 text-xl font-semibold">Bachelor of Science</p>
            <p className="mt-1 text-sm text-muted-foreground">Example University, 2026</p>
            <div className="mt-6 flex items-center gap-5">
                <QrMark
                    value={`${getSiteUrl()}/verify`}
                    label="QR code that opens the Acredia verification page"
                    className="h-28 w-28 shrink-0 rounded-lg border border-border"
                />
                <p className="text-sm leading-6 text-muted-foreground">
                    Show the code in person, or send the link by email or message.
                </p>
            </div>
            <p className="row-in mt-6 flex items-center gap-3 rounded-xl bg-secondary px-4 py-3 text-sm" style={{ animationDelay: '700ms' }}>
                <Link2 className="h-4 w-4 shrink-0 text-gold" />
                Link sent to an employer
            </p>
            <p className="row-in mt-3 flex items-center gap-3 rounded-xl bg-success px-4 py-3 text-sm font-medium text-white" style={{ animationDelay: '1700ms' }}>
                <ShieldCheck className="h-4 w-4 shrink-0" />
                The employer sees: credential verified
            </p>
        </div>
    );
}

export default function StudentsSolutionPage() {
    return (
        <SolutionPage
            title="What you earned, ready to show anyone"
            description="Keep the credentials your institution issues to you in one place, and share them with a link that any employer or university can check in seconds."
            visual={<ShareVisual />}
            featuresTitle="Yours to keep, yours to share"
            stepsTitle="How you get your credentials"
            benefitsTitle="Why it helps you"
            primaryCta={{ label: 'Sign in', href: '/auth/login' }}
            features={[
                {
                    icon: InfinityIcon,
                    title: 'Outlasts your institution',
                    description:
                        'The public record stays on the blockchain, even if your institution closes. You need no wallet; you can link one if you have it.',
                },
                {
                    icon: Share2,
                    title: 'Easy sharing',
                    description:
                        'Send employers a link or a QR code. They need no account to check it.',
                },
                {
                    icon: Fingerprint,
                    title: 'Private by default',
                    description:
                        'Your name, grades and documents are not on the blockchain. Only people you give your link to can see them.',
                },
                {
                    icon: Smartphone,
                    title: 'Works on any device',
                    description:
                        'Open your dashboard on a phone, tablet or computer.',
                },
                {
                    icon: Download,
                    title: 'Download your proof',
                    description:
                        'Download your credential and QR code to attach to a CV or portfolio.',
                },
                {
                    icon: Globe2,
                    title: 'Checked anywhere',
                    description:
                        'Employers and universities anywhere can check a credential the same way.',
                },
            ]}
            steps={[
                {
                    title: 'Get your account',
                    description:
                        'Your institution adds you, and Acredia emails you a link to choose your password.',
                },
                {
                    title: 'Receive your credentials',
                    description:
                        'Your institution issues them to you, and they appear in your dashboard.',
                },
                {
                    title: 'Share them',
                    description:
                        'Send a link or QR code. Anyone can confirm the credential is genuine.',
                },
            ]}
            benefits={[
                {
                    icon: ShieldCheck,
                    title: 'Hard to fake',
                    description:
                        'An edited copy does not match the public record, so yours can be trusted.',
                },
                {
                    icon: Zap,
                    title: 'Faster job applications',
                    description:
                        'Employers check your qualification in seconds instead of writing to your institution.',
                },
                {
                    icon: Award,
                    title: 'Goes where you go',
                    description:
                        'Use the same link for a job, a visa or another university.',
                },
                {
                    icon: Fingerprint,
                    title: 'You stay in control',
                    description: 'Decide when and with whom you share each credential.',
                },
            ]}
            ctaTitle="Already have an account?"
            ctaDescription="Sign in to see your credentials. If you have not been invited yet, ask your institution to add you."
        />
    );
}
