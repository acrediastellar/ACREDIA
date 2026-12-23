'use client';

import { useState } from 'react';
import { toast } from 'sonner';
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
import { Textarea } from '@/components/ui/textarea';
import { adminFetch, type AdminInstitutionSummary } from '@/lib/adminApi';
import { captureException } from '@/lib/debug';

/** Mounted only while open, so the form always starts from the saved values. */
export function EditInstitutionDialog({
    institution,
    onClose,
    onSaved,
}: {
    institution: AdminInstitutionSummary;
    onClose: () => void;
    onSaved: () => void;
}) {
    const [form, setForm] = useState({
        name: institution.name,
        country: institution.country ?? '',
        accreditationRef: institution.accreditationRef ?? '',
        internalNotes: institution.internalNotes ?? '',
    });
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const set = (field: keyof typeof form, value: string) =>
        setForm((previous) => ({ ...previous, [field]: value }));

    const save = async (event: React.FormEvent) => {
        event.preventDefault();
        setSaving(true);
        setError('');
        try {
            await adminFetch(`/api/admin/institutions/${institution.id}`, {
                method: 'PATCH',
                body: JSON.stringify(form),
            });
            toast.success('Details saved');
            onClose();
            onSaved();
        } catch (err) {
            captureException(err, { context: 'adminEditInstitution' });
            setError(err instanceof Error ? err.message : 'Failed to save the details');
            setSaving(false);
        }
    };

    return (
        <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>Edit details</DialogTitle>
                    <DialogDescription>
                        Credentials already issued keep the name they were issued with.
                    </DialogDescription>
                </DialogHeader>
                <form onSubmit={save} className="space-y-4">
                    <div className="space-y-2">
                        <Label htmlFor="edit-name">Institution name</Label>
                        <Input
                            id="edit-name"
                            value={form.name}
                            maxLength={200}
                            onChange={(event) => set('name', event.target.value)}
                            required
                        />
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <div className="space-y-2">
                            <Label htmlFor="edit-country">Country or region</Label>
                            <Input
                                id="edit-country"
                                value={form.country}
                                maxLength={100}
                                onChange={(event) => set('country', event.target.value)}
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="edit-accreditation">Accreditation ref</Label>
                            <Input
                                id="edit-accreditation"
                                value={form.accreditationRef}
                                maxLength={200}
                                onChange={(event) => set('accreditationRef', event.target.value)}
                            />
                        </div>
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="edit-notes">Internal notes</Label>
                        <Textarea
                            id="edit-notes"
                            value={form.internalNotes}
                            maxLength={2000}
                            onChange={(event) => set('internalNotes', event.target.value)}
                        />
                        <p className="text-xs text-muted-foreground">
                            Only administrators can read these.
                        </p>
                    </div>
                    {error && (
                        <p
                            role="alert"
                            className="rounded-lg border border-destructive/25 bg-destructive/8 px-4 py-3 text-sm text-destructive"
                        >
                            {error}
                        </p>
                    )}
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
                            Cancel
                        </Button>
                        <Button type="submit" disabled={saving}>
                            {saving ? 'Saving…' : 'Save details'}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
