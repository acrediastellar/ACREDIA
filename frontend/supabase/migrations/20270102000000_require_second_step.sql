-- =====================================================================
-- Staff data needs the second sign-in step in the database too.
--
-- The app refuses staff and administrators who only gave a password. The
-- public key also lets a browser ask the database directly, so a stolen
-- password alone could still read every student of an institution. Each staff
-- read policy goes through these helpers, so the check belongs here.
--
-- `aal` is how the person signed in: aal1 with a password, aal2 with the code
-- from their authenticator as well. Students' own-record policies do not use
-- these helpers and do not change. The service role is not affected.
-- =====================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
    AND EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE id = auth.uid()
        AND role = 'admin'
    );
$$;

CREATE OR REPLACE FUNCTION public.user_institution_ids(p_user_id UUID DEFAULT auth.uid())
RETURNS SETOF UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT institution_id
    FROM public.institution_users
    WHERE auth_user_id = p_user_id
      AND status = 'active'
      AND (
          (p_user_id IS NOT DISTINCT FROM auth.uid() AND coalesce(auth.jwt() ->> 'aal', '') = 'aal2')
          OR coalesce(auth.jwt() ->> 'role', '') = 'service_role'
          OR nullif(current_setting('request.jwt.claims', true), '') IS NULL
      );
$$;

CREATE OR REPLACE FUNCTION public.user_issuer_institution_ids(p_user_id UUID DEFAULT auth.uid())
RETURNS SETOF UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT institution_id
    FROM public.institution_users
    WHERE auth_user_id = p_user_id
      AND status = 'active'
      AND role IN ('owner', 'issuer', 'admin', 'poc')
      AND (
          (p_user_id IS NOT DISTINCT FROM auth.uid() AND coalesce(auth.jwt() ->> 'aal', '') = 'aal2')
          OR coalesce(auth.jwt() ->> 'role', '') = 'service_role'
          OR nullif(current_setting('request.jwt.claims', true), '') IS NULL
      );
$$;

-- The app reads this before the second step, to know that it must ask for it.
DROP POLICY IF EXISTS "Members can view own membership" ON public.institution_users;
CREATE POLICY "Members can view own membership"
    ON public.institution_users FOR SELECT
    TO authenticated
    USING (auth_user_id = (SELECT auth.uid()));

-- Resetting a lost authenticator is recorded in the activity log.
ALTER TABLE public.admin_audit_logs
    DROP CONSTRAINT IF EXISTS admin_audit_logs_action_check;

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
            'reset_two_step',
            'authorize_institution',
            'suspend_institution',
            'revoke_credential',
            'pause_contract',
            'resume_contract',
            'set_guardian',
            'cancel_owner_transfer'
        )
    );

COMMIT;
