-- ============================================================================
-- One student record per institution, and invitations sent by email
-- ============================================================================
-- `students.email` and `students.wallet_address` were unique across Acredia, so
-- a graduate of one institution could never be added by another. A record now
-- belongs to one institution, and all of a person's records share one login
-- (`auth_user_id`).
--
-- Invitations now go to the student's own inbox, never to the institution, so
-- they are recorded as `invite_student`. The older actions stay in the list for
-- the entries already in the log.
-- ============================================================================

BEGIN;

ALTER TABLE public.students DROP CONSTRAINT IF EXISTS students_email_key;
ALTER TABLE public.students DROP CONSTRAINT IF EXISTS students_wallet_address_key;

CREATE UNIQUE INDEX IF NOT EXISTS idx_students_institution_email
    ON public.students (institution_id, lower(email))
    WHERE institution_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_students_institution_wallet
    ON public.students (institution_id, wallet_address)
    WHERE institution_id IS NOT NULL AND wallet_address IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_students_auth_user
    ON public.students (auth_user_id)
    WHERE auth_user_id IS NOT NULL;

COMMENT ON COLUMN public.students.auth_user_id IS
    'The student''s login. Shared by every institution''s record for the same person.';

ALTER TABLE public.admin_audit_logs
    DROP CONSTRAINT IF EXISTS admin_audit_logs_action_check;

-- NOT VALID: re-running schema.sql must accept rows with later actions. The
-- newest migration of this constraint validates them.
ALTER TABLE public.admin_audit_logs
    ADD CONSTRAINT admin_audit_logs_action_check CHECK (
        action IN (
            'poc_handover',
            'generate_recovery_link',
            'generate_invite_link',
            'regenerate_invite_link',
            'deactivate_account',
            'update_institution',
            'create_institution',
            'accept_invite',
            'triage_self_signup',
            'create_student',
            'update_student',
            'deactivate_student',
            'reactivate_student',
            'bulk_import_students',
            'generate_student_invite',
            'invite_student',
            'claim_wallet_attempt',
            'claim_wallet_success',
            'invite_member',
            'resend_member_invite',
            'remove_member',
            'change_member_role',
            'authorize_institution',
            'suspend_institution',
            'revoke_credential',
            'pause_contract',
            'resume_contract',
            'set_guardian',
            'cancel_owner_transfer'
        )
    ) NOT VALID;

COMMIT;
