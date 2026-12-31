-- ============================================================================
-- A wallet for each member of staff (docs/decisions/0015)
-- ============================================================================
-- Which wallets may issue for an institution is decided by the contract and
-- read from there. This table only says who a wallet belongs to, proven by a
-- signature, so that the team page and the credential list can show a name.
--
-- Safe to run while the previous release is live: it only adds.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.institution_staff_wallets (
    institution_id UUID NOT NULL REFERENCES public.institutions (id) ON DELETE CASCADE,
    wallet_address TEXT NOT NULL CHECK (wallet_address ~ '^G[A-Z2-7]{55}$'),
    auth_user_id   UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    linked_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- Within an institution a wallet belongs to one person. A person who
    -- changes wallets keeps the old row: it names who issued with it.
    PRIMARY KEY (institution_id, wallet_address)
);

COMMENT ON TABLE public.institution_staff_wallets IS
    'The person behind each staff wallet, proven by signature. It grants nothing: the contract '
    'decides which wallets may issue. Read and written only by the server.';

CREATE INDEX IF NOT EXISTS institution_staff_wallets_auth_user_id_idx
    ON public.institution_staff_wallets (auth_user_id);

ALTER TABLE public.institution_staff_wallets ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.institution_staff_wallets FROM anon, authenticated;
GRANT ALL ON public.institution_staff_wallets TO service_role;

ALTER TABLE public.credentials
    ADD COLUMN IF NOT EXISTS issued_by_wallet_address TEXT;

COMMENT ON COLUMN public.credentials.issued_by_wallet_address IS
    'The wallet that signed: issuer_wallet_address itself or one of its staff wallets. '
    'Null for credentials from a contract without staff wallets.';

COMMIT;
