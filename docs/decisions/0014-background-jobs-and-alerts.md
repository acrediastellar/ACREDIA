# 0014 — Background jobs and alerts

**Status:** Accepted
**Date:** 2026-12-31

## Context

The email worker and the indexer were endless processes, and nothing on the host ran
them. Notices waited forever, changes made on the blockchain outside the app never
reached the database, and nobody was told when something broke. The queue also counted
each attempt twice and lost a job whose worker died.

## Decision

- One route, `/api/cron/jobs`, runs both every 15 minutes through Vercel Schedules.
  Each step runs on its own, so one failing does not stop the others, and a lock keeps
  two runs from overlapping. It is one schedule because the free plan allows 5,000 runs
  a month and two would need about 6,000.
- A notice is also sent right after the action that caused it. The schedule is for
  retries and for anything left behind.
- When the provider refuses us, the run stops and no notice loses an attempt.
- The indexer skips and reports an event that can never be recorded, and does not move
  on when the database is unavailable.
- Server errors are saved in our own database, grouped, with emails, keys, tokens and
  wallet addresses removed. A new error sends one email to the administrators.
- A GitHub workflow checks the site from outside, because a stopped schedule or broken
  email cannot report itself.

## Options considered

- **A timer in the database (`pg_cron` with `pg_net`):** runs every minute, but keeps a
  second copy of the secret, readable by other database roles while a request waits.
- **A separate always-on server:** the fastest, but another service to pay for and run.
- **Sentry:** better grouping and browser errors, but sends error data to another
  company. To be considered again before mainnet.

## Consequences

- Blockchain changes made outside the app appear within about 30 minutes. Verification
  is not affected: it reads the contract.
- Vercel Schedules is in beta. The route is ordinary HTTP with a secret, so any other
  scheduler can call it.
- If the jobs stop for about 7 days, the network drops the events that were missed.
- Browser errors are not collected.
