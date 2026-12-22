-- ============================================================================
-- Link credentials to students who had already claimed their wallet
-- ============================================================================
-- Issuance matched students only within the issuing institution, so a
-- credential issued after a student claimed their account was saved without a
-- student_id and never appeared in that account. The app now links these at
-- issuance; this repairs the rows saved before.
--
-- Only wallets proven by signature (claimed_at) or listed by the issuing
-- institution itself are linked. Safe to run again.
-- ============================================================================

BEGIN;

UPDATE public.credentials c
SET student_id = s.id
FROM public.students s
WHERE c.student_id IS NULL
  AND s.wallet_address = c.student_wallet_address
  AND (s.claimed_at IS NOT NULL OR s.institution_id = c.institution_id);

COMMIT;
