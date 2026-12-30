-- ============================================================================
-- A student's wallet is optional, belongs to the person, and is proven
-- ============================================================================
-- Institutions used to type a wallet address for each student, and nothing
-- showed that the student controlled it. Now a student can link one wallet to
-- their own account by signing a message (/api/student/wallet), and a
-- credential can be issued without any wallet (docs/decisions/0012).
--
-- `students.wallet_address` stays so that this file is safe to run while the
-- previous release is live, but nothing reads it any more.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.student_wallets (
    auth_user_id   UUID PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
    wallet_address TEXT NOT NULL UNIQUE CHECK (wallet_address ~ '^G[A-Z2-7]{55}$'),
    linked_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.student_wallets IS
    'The wallet a student proved by signature. One per account, and one account per wallet. '
    'Written only by the server.';
COMMENT ON COLUMN public.students.wallet_address IS
    'Unused since 2026-12-31: see public.student_wallets.';

ALTER TABLE public.student_wallets ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.student_wallets FROM anon, authenticated;
GRANT SELECT ON public.student_wallets TO authenticated;
GRANT ALL ON public.student_wallets TO service_role;

DROP POLICY IF EXISTS "Students can view their own wallet" ON public.student_wallets;
CREATE POLICY "Students can view their own wallet"
    ON public.student_wallets FOR SELECT
    TO authenticated
    USING (auth_user_id = (SELECT auth.uid()));

COMMIT;
