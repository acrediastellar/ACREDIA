import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { AuthShell } from '@/components/auth/AuthShell';

/** Says how an administrator is added, without publishing how the server decides. */
export default function AdminSetupPage() {
    return (
        <AuthShell
            variant="admin"
            title="Administrator accounts"
            subtitle="They cannot be created on this website."
            footer={
                <Button asChild variant="outline" size="lg" className="w-full">
                    <Link href="/auth/admin-login">Back to administrator sign-in</Link>
                </Button>
            }
        >
            <p className="text-sm leading-6 text-muted-foreground">
                The person who runs Acredia&apos;s servers adds administrators. Ask them to add your
                email, then use the link they send you to choose a password.
            </p>
        </AuthShell>
    );
}
