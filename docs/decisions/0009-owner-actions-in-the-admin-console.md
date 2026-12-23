# 0009 — Contract owner actions in the admin console

**Status:** Accepted
**Date:** 2026-12-23

## Context

The contract lets its owner withdraw an issuer, revoke any credential and pause
everything. The console offered only "authorize", so the rest needed the CLI,
which the [fraudulent issuer exercise](../incidents/exercises/2026-10-17-fraudulent-issuer-tabletop.md)
recorded as gap F-7. The overview also hid every number until the owner wallet
was connected, although the server never needed one.

## Decision

- The console can suspend and reinstate an institution, revoke a credential as
  the platform, and pause or resume the contract. Each asks for confirmation,
  and all but granting rights ask for a reason.
- **The contract is the authority.** The browser signs, then the server checks
  the contract or the transaction's event before it changes the database.
  "Suspended" can therefore never be shown while the wallet can still issue.
- Every action is written to `admin_audit_logs`, shown under Activity.
- Signing and recording are separate steps. If recording fails, trying again
  records the same transaction and does not sign another.
- **Only owner actions need the owner wallet.** The overview, institutions,
  activity and messages need only an administrator's session. This replaces the
  gate described in [0001](0001-single-admin-console.md).

## Consequences

- With a multi-signature owner account, one wallet's signature is not enough,
  so these buttons cannot complete an action. Until the console can collect
  signatures, use the CLI procedure in the [incident runbook](../ops/incident-response.md).
- A suspended institution can still revoke credentials it issued: the contract
  checks the original issuer, not its authorization.
