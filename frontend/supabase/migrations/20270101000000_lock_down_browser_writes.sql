-- =====================================================================
-- Browser sessions may read the database, never write to it.
--
-- Supabase grants anon and authenticated every privilege on new public
-- tables, leaving row policies as the only protection. That left holes:
--
--   * profiles: a user could change the email on their own profile.
--     Invitations and contact changes look accounts up by that email, so an
--     existing account could claim an address and be handed the student
--     record, or the team role, meant for the person who owns it.
--   * api_keys: a member could add or restore keys without the server's
--     checks, and read the stored key hashes.
--   * admin tables: an admin session could write directly, skipping the
--     server's email allowlist and the audit log.
--
-- The app writes only through its server routes, which use the service role
-- and are not affected.
-- =====================================================================

-- 1. No writes on any table, now or for tables added later.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLES FROM anon, authenticated;

-- 2. Tables no browser reads either.
REVOKE ALL ON public.api_keys, public.jobs, public.wallet_claim_nonces FROM anon, authenticated;

-- 3. Policies that can no longer apply. Each admin "manage" policy sits
--    beside a "view" policy, so what admins may read does not change.
DROP POLICY IF EXISTS "Profiles can update own profile" ON public.profiles;
DROP POLICY IF EXISTS "Institutions can view own api keys" ON public.api_keys;
DROP POLICY IF EXISTS "Institutions can insert own api keys" ON public.api_keys;
DROP POLICY IF EXISTS "Institutions can update own api keys" ON public.api_keys;
DROP POLICY IF EXISTS "Admin can manage all api keys" ON public.api_keys;
DROP POLICY IF EXISTS "Admin can view jobs" ON public.jobs;
DROP POLICY IF EXISTS "Admin can manage jobs" ON public.jobs;
DROP POLICY IF EXISTS "Admin can view wallet claim nonces" ON public.wallet_claim_nonces;
DROP POLICY IF EXISTS "Admin can manage contact messages" ON public.contact_messages;
DROP POLICY IF EXISTS "Admin can manage credential pins" ON public.credential_pins;
DROP POLICY IF EXISTS "Admin can manage indexer state" ON public.indexer_state;
DROP POLICY IF EXISTS "Admin can manage all institution users" ON public.institution_users;
DROP POLICY IF EXISTS "Admin can insert admin audit logs" ON public.admin_audit_logs;
DROP POLICY IF EXISTS "Admin can insert verification logs" ON public.verification_logs;

-- 4. These two run with their owner's rights, so they must not depend on the
--    caller's search_path.
ALTER FUNCTION public.handle_new_user() SET search_path = public;
ALTER FUNCTION public.prevent_profile_role_escalation() SET search_path = public;
