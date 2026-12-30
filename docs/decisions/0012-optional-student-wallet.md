# 0012 — The student's wallet is optional

**Status:** Accepted
**Date:** 2026-12-30

## Context

Every credential had to name a Stellar wallet for the student. In practice the
institution typed an address in, which caused three problems.

1. Most students have no wallet, so nothing could be issued to them until they
   installed one and sent the address.
2. Nothing showed that the student controlled the address. A typing mistake
   fixed a stranger's wallet into a permanent public record.
3. One address on every credential let anyone link all of a student's
   credentials together on the public ledger.

The wallet added little: `credential_hash` already commits to the student's name
and everything else in the credential.

## Decision

- In the contract, `student` is `Option<Address>` in `issue_credential`,
  `batch_issue_credential`, the stored `Credential` and `credential_issued`.
- Institutions choose a student from their own list. They no longer enter
  wallets. The app saves which student a credential belongs to; it does not
  work it out from a wallet.
- A student can link one wallet to their account by signing a single-use message
  that names their email address and the wallet (`student_wallets`). New
  credentials then name it. Unlinking or changing it does not alter earlier
  credentials.
- When a credential names a wallet on-chain, its hashed content must name the
  same one, and the reverse. Otherwise it is reported as not matching.

## Consequences

- A student needs only an email address to receive, see and share credentials.
- Without a wallet, a student cannot prove by signature that a credential is
  theirs. A verifier compares the name with an identity document, as with a
  paper certificate.
- A credential issued without a wallet cannot gain one later. The institution
  would have to revoke it and issue it again.
- The indexer cannot tell whose credential it is when no wallet is named. The
  app's own record says so.
- `students.wallet_address` is unused and can be dropped in a later release.
