# 0010 — Emergency controls in the contract

**Status:** Accepted
**Date:** 2026-12-23

## Context

Testing the admin console on testnet showed four rules that would hurt in a
real incident. After mainnet, changing any of them takes a 7-day upgrade
([0005](0005-upgrade-timelock.md)), so they were settled first.

1. An issuer withdrawn for fraud or a stolen wallet could still revoke, forever,
   every genuine credential it had issued.
2. Pausing also blocked the platform's own revocation, so responders had to
   reopen the contract to revoke fraudulent credentials.
3. On mainnet the owner is a 2-of-3 multisig. Nobody could pause until two
   holders had signed.
4. An ownership transfer proposed to a wrong address could be accepted at any
   later time. Nothing withdrew it.

## Decision

- `revoke_credential` requires the issuer to be authorized
  (`IssuerNotAuthorized`). Re-authorizing gives the right back.
- `admin_revoke_credential` works while paused. This replaces "respects the
  emergency pause" in [0004](0004-owner-credential-revocation-override.md).
- The owner can set a **guardian** (`set_guardian`). It can call
  `guardian_pause` and nothing else. Only the owner can `unpause`, or replace
  or remove the guardian.
- `cancel_owner_transfer` withdraws a transfer that has not been accepted.

`paused` now carries `by`, the address that paused.

## Consequences

- One person can stop all issuing at once. If the guardian key is stolen, the
  worst it can do is pause: remove the guardian first, then unpause.
- The guardian must be a different key from any owner key.
- While an institution is suspended, or after it changes wallet, revocations of
  its earlier credentials may need the platform.
- The guardian survives an ownership transfer. A new owner should review it.
