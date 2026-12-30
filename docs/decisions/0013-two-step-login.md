# 0013 — Two-step login for staff and administrators

**Status:** Accepted
**Date:** 2026-12-30

## Context

A password was the only thing protecting admin and institution accounts. Issuing
and revoking also need the wallet, but the consoles hold every student's name,
email and credentials. One stolen or reused password was enough to read them.

## Decision

- Administrators and every institution member, viewers included, sign in with a
  password **and** a code from an authenticator app (TOTP, through Supabase
  Auth). There is no opt-out. Students sign in with a password.
- The rule is enforced in three places:
  - `requireAuthenticatedRequest`, which every signed-in API route uses, answers
    `403` until the second step is done;
  - the database helpers `is_admin()`, `user_institution_ids()` and
    `user_issuer_institution_ids()` require it, because a browser can also ask
    the database directly with the public key;
  - the consoles send people to `/auth/two-step`. This is only for convenience.
- Accepting an invitation needs the password only. Setup follows, before the
  console opens.
- Each person can have two authenticators, main and backup. The last one cannot
  be removed in the app.
- The password rule stays at 8 characters or more, with an upper-case letter, a
  lower-case letter and a number. A 15-character minimum was considered and
  rejected as too hard on users, now that staff also need a code.

SMS codes were rejected: they cost money per message and can be taken over by
moving a phone number to another SIM. Passkeys resist phishing better, but were
left for later: Supabase's support for them is not enabled in this project.

## When a phone is lost

1. Use the backup authenticator.
2. An institution owner resets a colleague from the Team page.
3. An administrator resets any member, and records how they checked who asked
   ([support procedures](../support-procedures.md)).
4. For an administrator, whoever runs Supabase removes the authenticator there.

Resets of members are in the activity log. A reset does not sign anyone in: the
password is still needed, and a new authenticator is set up at the next sign-in.

## Consequences

- An account that has never set up an authenticator can be claimed by someone
  who has its password. Staff should set theirs up soon after this ships.
- After a reset, API routes refuse the old session at once. Direct database reads
  can continue until its token expires, at most one hour.
- Students have a password only, so for them that rule is the only protection.
- A code can still be phished by a convincing fake site. Passkeys would fix that.
