'use client';

import { useCallback, useEffect, useState } from 'react';
import { Smartphone } from 'lucide-react';
import { toast } from 'sonner';
import { AuthenticatorSetup, FormError } from '@/components/auth/SecondStep';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { getErrorMessage } from '@/lib/authFlow';
import { formatDate } from '@/lib/adminApi';
import { MAX_AUTHENTICATORS } from '@/lib/secondStep';
import { listAuthenticators, removeAuthenticator, type Authenticator } from '@/lib/secondStepClient';

/** The signed-in person's authenticators: add a backup, or replace an old phone. */
export function TwoStepPanel() {
    const [items, setItems] = useState<Authenticator[] | null>(null);
    const [error, setError] = useState('');
    const [adding, setAdding] = useState(false);
    const [removingId, setRemovingId] = useState<string | null>(null);

    const load = useCallback(
        () =>
            listAuthenticators()
                .then((list) => {
                    setItems(list);
                    setError('');
                })
                .catch((err: unknown) => setError(getErrorMessage(err, 'Could not load your authenticators.'))),
        [],
    );

    useEffect(() => {
        void load();
    }, [load]);

    const remove = async (item: Authenticator) => {
        setRemovingId(item.id);
        try {
            await removeAuthenticator(item.id);
            toast.success(`${item.name} removed.`);
            await load();
        } catch (err) {
            toast.error(getErrorMessage(err, 'Could not remove it. Try again.'));
        } finally {
            setRemovingId(null);
        }
    };

    return (
        <Card className="gap-0 p-6">
            <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <Smartphone className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                    <h2 className="text-lg font-semibold text-foreground">Two-step login</h2>
                    <p className="mt-1 text-sm leading-6 text-muted-foreground">
                        Signing in needs a code from your authenticator app.
                        {items?.length === 1 &&
                            ' Add a backup on a second device, so losing your phone does not lock you out.'}
                    </p>
                </div>
            </div>

            {error && (
                <div className="mt-5">
                    <FormError>{error}</FormError>
                </div>
            )}

            {items && items.length > 0 && (
                <ul className="mt-5 divide-y divide-border rounded-lg border border-border">
                    {items.map((item) => (
                        <li key={item.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                            <div>
                                <p className="font-medium text-foreground">{item.name}</p>
                                <p className="text-xs text-muted-foreground">Added {formatDate(item.addedAt)}</p>
                            </div>
                            {/* The last one stays: this account cannot sign in without it. */}
                            {items.length > 1 && (
                                <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => void remove(item)}
                                    disabled={removingId !== null}
                                    aria-label={`Remove ${item.name}`}
                                >
                                    {removingId === item.id ? 'Removing…' : 'Remove'}
                                </Button>
                            )}
                        </li>
                    ))}
                </ul>
            )}

            {items && items.length < MAX_AUTHENTICATORS && (
                <Button variant="outline" className="mt-5 self-start" onClick={() => setAdding(true)}>
                    Add a backup authenticator
                </Button>
            )}

            <Dialog open={adding} onOpenChange={setAdding}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Add a backup authenticator</DialogTitle>
                        <DialogDescription>Use a different device from your first one.</DialogDescription>
                    </DialogHeader>
                    <AuthenticatorSetup
                        submitLabel="Add authenticator"
                        onDone={async () => {
                            setAdding(false);
                            toast.success('Backup authenticator added.');
                            await load();
                        }}
                    />
                </DialogContent>
            </Dialog>
        </Card>
    );
}
