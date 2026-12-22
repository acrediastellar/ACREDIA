-- Seed data for local development (`npx supabase start` / `supabase db reset`).
--
-- Deliberately minimal. Users, institutions, students and credentials are not
-- seeded: profiles belong to real auth users, and a credential only verifies if
-- it exists on the Stellar contract. Create them through the app instead
-- (Admin -> Institutions -> invite), so local data takes the same path as
-- production data.

INSERT INTO public.indexer_state (id, last_ledger)
VALUES ('main', 0)
ON CONFLICT (id) DO NOTHING;
