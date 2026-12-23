-- Admin controls: audit vocabulary for on-chain admin actions, and credential
-- totals computed by the database.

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
            'resume_contract'
        )
    ) NOT VALID;

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created
    ON public.admin_audit_logs (created_at DESC);

-- Reading every credential row to count them silently stops at the API's
-- 1,000-row limit, so totals were wrong for a platform larger than that.
CREATE OR REPLACE FUNCTION public.admin_credential_counts()
RETURNS TABLE (institution_id UUID, total BIGINT, active BIGINT)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
    SELECT c.institution_id, COUNT(*), COUNT(*) FILTER (WHERE NOT COALESCE(c.revoked, false))
    FROM public.credentials c
    WHERE c.institution_id IS NOT NULL
    GROUP BY c.institution_id;
$$;

REVOKE ALL ON FUNCTION public.admin_credential_counts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_credential_counts() TO service_role;

COMMIT;
