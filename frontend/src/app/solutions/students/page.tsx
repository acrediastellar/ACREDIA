import {
    Award,
    Download,
    Fingerprint,
    Globe2,
    GraduationCap,
    Infinity as InfinityIcon,
    Share2,
    ShieldCheck,
    Smartphone,
    Zap,
} from 'lucide-react';
import { SolutionPage } from '@/components/marketing/SolutionPage';

export default function StudentsSolutionPage() {
    return (
        <SolutionPage
            eyebrow="For students"
            eyebrowIcon={GraduationCap}
            title="Own your academic"
            titleHighlight="achievements."
            description="See the credentials your institution has issued to you, and share them with a link that any employer can check in seconds."
            primaryCta={{ label: 'Claim your credentials', href: '/claim' }}
            features={[
                {
                    icon: InfinityIcon,
                    title: 'Issued to your wallet',
                    description:
                        'The public record names your wallet and stays on the blockchain, even if your institution closes.',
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
                        'Your institution invites you. If it has already issued you a credential, claim it with the wallet it was issued to.',
                },
                {
                    title: 'Receive your credentials',
                    description:
                        'Your institution issues them to your wallet, and they appear in your dashboard.',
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
            ctaTitle="Already been issued a credential?"
            ctaDescription="Connect the wallet it was issued to and create your account. It is free."
        />
    );
}
