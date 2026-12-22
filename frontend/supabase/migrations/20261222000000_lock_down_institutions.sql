-- Lock down public.institutions for browser clients.
--
-- Before this, with only the public anon key and a normal login:
--   * an issuer-role member could UPDATE any column of their own institution,
--     including `verified` and `status`, and so list an institution Acredia
--     never authorized in the public "Verified issuers" registry;
--   * any signed-in user could SELECT every column of every institution,
--     including `internal_notes`, `email` and `poc_name`;
--   * nobody signed out could read verified institutions, so the public
--     registry, which reads with the anon key, was always empty.
--
-- Every write goes through a server route using the service role, which
-- bypasses RLS, so no browser role needs write access.

DROP POLICY IF EXISTS "Institutions can update own data" ON public.institutions;
DROP POLICY IF EXISTS "Admin can update institutions" ON public.institutions;
DROP POLICY IF EXISTS "Authenticated users can read institution names" ON public.institutions;

-- The registry is public by design. Members still see their own institution,
-- and admins all of them, through the existing SELECT policies.
DROP POLICY IF EXISTS "Public can read verified institutions" ON public.institutions;
CREATE POLICY "Public can read verified institutions"
  ON public.institutions FOR SELECT
  TO anon, authenticated
  USING (verified = true);

-- Table-wide grants go first: a column grant cannot narrow a table grant.
REVOKE ALL ON public.institutions FROM anon, authenticated;

-- Never add internal_notes, email, poc_name or created_by_admin_id here.
GRANT SELECT (id, name, wallet_address, verified, status, authorization_tx_hash, created_at)
  ON public.institutions TO anon, authenticated;
