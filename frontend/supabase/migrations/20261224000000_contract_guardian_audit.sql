-- Audit vocabulary for the contract's emergency key and for cancelling an
-- ownership transfer.

BEGIN;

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
