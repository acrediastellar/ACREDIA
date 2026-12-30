# 0011 — Student accounts by invitation only

**Status:** Accepted
**Date:** 2026-12-30

## Context

A student could get an account in two ways: a link that the institution copied
from its console, or a public page (`/claim`) where anyone holding the right
wallet signed a message. Both had problems.

1. The institution could open the copied link itself and set the student's
   password.
2. The claim page needed a wallet and a signature before the student could see
   anything, and most students have no wallet.
3. Email and wallet were unique across the whole platform, so a second
   institution could not add someone who already studied elsewhere.
4. Mail scanners open links. A one-click invitation could be used up before the
   student saw it.

## Decision

- The institution adds the student and Acredia emails the invitation. The link
  goes only to the student's inbox and is never returned by the API.
- `/claim` and its API routes are removed. There is no student sign-up page.
- One `students` row per institution and person. All rows of one person share
  one `auth_user_id`, matched by email. Email and wallet are unique within an
  institution, not across the platform.
- The invitation carries a `token_hash` that is spent when the student submits
  the password form, not when the link is opened.

## Consequences

- Student accounts depend on email delivery. Custom SMTP must be working before
  the first institution is invited, and its hourly limit sets how fast a large
  list can be invited.
- Whoever controls the email address controls the account. A wrong address on
  the list invites the wrong person, so the institution must check its list.
- A student who loses the mailbox cannot change the address alone yet.
- An institution sees only its own row for a student, never the others.
