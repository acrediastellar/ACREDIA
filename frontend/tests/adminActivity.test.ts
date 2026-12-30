import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { auditActorId } from '../src/lib/adminAudit';
import { ACTION_LABELS, actionLabel, describeAuditEntry } from '../src/lib/adminActivity';

const entry = (details: Record<string, unknown>, extra = {}) => ({
    action: 'x',
    previousPocEmail: null,
    newPocEmail: null,
    details,
    ...extra,
});

describe('admin activity wording', () => {
    it('has a plain label for every action the database accepts', () => {
        const sql = readFileSync(
            path.resolve(__dirname, '../supabase/migrations/20270102000000_require_second_step.sql'),
            'utf8',
        );
        const actions = [...sql.slice(sql.indexOf('action IN (')).matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
        expect(actions.length).toBeGreaterThan(20);
        expect(Object.keys(ACTION_LABELS).sort()).toEqual([...new Set(actions)].sort());
        expect(actionLabel('something_new')).toBe('something new');
    });

    it('says what happened, and nothing when there is nothing to add', () => {
        expect(describeAuditEntry(entry({ reason: 'Admin fallback link generation' }))).toBeNull();
        expect(
            describeAuditEntry(entry({ verificationMethod: 'Phone call' }, { previousPocEmail: 'a@x', newPocEmail: 'b@x' })),
        ).toBe('a@x → b@x · Checked by: Phone call');
        expect(describeAuditEntry(entry({ changes: { name: {}, accreditation_ref: {} } }))).toBe(
            'Changed name, accreditation reference',
        );
    });
});

describe('auditActorId', () => {
    it('names the administrator, or the member who acted on their own team', () => {
        expect(auditActorId({ actor_admin_id: 'admin', details: { actorUserId: 'member' } })).toBe('admin');
        expect(auditActorId({ actor_admin_id: null, details: { actorUserId: 'member' } })).toBe('member');
        expect(auditActorId({ actor_admin_id: null, details: {} })).toBeNull();
    });
});
