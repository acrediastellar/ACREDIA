'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { FormError } from '@/components/auth/SecondStep';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { adminFetch } from '@/lib/adminApi';
import { getErrorMessage } from '@/lib/authFlow';
import type { InstitutionMemberView } from '@/lib/institutionMembers';

/** Resets a member's two-step login, recording how the administrator checked who asked. */
export function ResetTwoStepDialog({
    institutionId,
    member,
    onClose,
    onDone,
}: {
    institutionId: string;
    member: InstitutionMemberView;
    onClose: () => void;
    onDone: () => void;
}) {
    const [verificationMethod, setVerificationMethod] = useState('');
    const [error, setError] = useState('');
    const [working, setWorking] = useState(false);
    const name = member.name ?? member.email ?? 'This member';

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault();
        setError('');
        setWorking(true);
        try {
            await adminFetch(`/api/admin/institutions/${institutionId}/members/${member.id}/reset-two-step`, {
                method: 'POST',
                body: JSON.stringify({ verificationMethod }),
            });
            toast.success('Two-step login reset.');
            onDone();
        } catch (err) {
            setError(getErrorMessage(err, 'Could not reset two-step login.'));
        } finally {
            setWorking(false);
        }
    };

    return (
        <Dialog open onOpenChange={(open) => !open && !working && onClose()}>
            <DialogContent>
                <form onSubmit={handleSubmit} className="space-y-5">
                    <DialogHeader>
                        <DialogTitle>Reset two-step login?</DialogTitle>
                        <DialogDescription>
                            {name} will sign in with their password and set up a new authenticator. Until they do,
                            the password alone protects the account, so check who is asking first.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-2">
                        <Label htmlFor="reset-verification">How you checked their identity</Label>
                        <Input
                            id="reset-verification"
                            value={verificationMethod}
                            onChange={(event) => setVerificationMethod(event.target.value)}
                            placeholder="Called the registrar on the published number"
                            required
                            minLength={5}
                            maxLength={500}
                        />
                    </div>
                    <FormError>{error}</FormError>
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={onClose} disabled={working}>
                            Cancel
                        </Button>
                        <Button type="submit" disabled={working}>
                            {working ? 'Resetting…' : 'Reset two-step login'}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
