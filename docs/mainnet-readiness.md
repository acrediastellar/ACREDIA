# Mainnet Readiness

**Acredia runs on Stellar testnet today.** It is built so that moving to mainnet
is a configuration change, not a rewrite — but configuration is deliberately
*not* the only gate. This document states, honestly and in public, what is
finished, what is not, and what must be true before the switch is thrown.

> **Current status: not ready for mainnet.** The app and the contract work on
> testnet. What is left is mostly an independent audit, key custody, hosting and
> monitoring.

**Last reviewed:** 2026-12-30

---

## 1. Readiness at a glance

| Area | Status | Blocks mainnet? |
|---|---|---|
| Application and network switch | ✅ Ready | No |
| Database schema, access rules, data integrity | ✅ Ready | No |
| Contract code | ✅ Internal review closed; the owner is set at deploy | No |
| Automated tests | ✅ 1,341 unit and integration, 173 database rule, 100 browser and 102 contract tests (31 Dec 2026) | No |
| **Independent contract audit** | ❌ Not started | **Yes** ([3.1](#31-independent-smart-contract-audit--scope-documented-engagement-pending)) |
| **Contract owner key** | ⚠️ 2-of-3 multisig decided; not set up or rehearsed. Testnet uses one key | **Yes** ([3.2](#32-contract-owner-key-custody--decided-rehearsal-pending)) |
| **Credential storage life (keeper)** | ⚠️ Scheduled daily; restore rehearsal, an independent alert and more capacity are missing | **Yes** ([3.3](#33-credential-ttl--keeper-strategy--code-verified-deployment-and-rehearsal-pending)) |
| **Redis and RPC for mainnet** | ⚠️ Redis runs on the testnet deployment. Mainnet needs its own Redis and a paid RPC provider | **Yes** ([3.4](#34-rate-limiting-and-rpc--testnet-done-mainnet-to-set-up)) |
| **Background jobs and alerts** | ⚠️ Scheduled every 15 minutes, with saved errors and alerts; a paging tool and faster runs need paid plans | No ([3.5](#35-background-jobs-email-and-sign-in)) |
| **Email sending** | ❌ Custom SMTP and an own domain are missing | **Yes** ([3.5](#35-background-jobs-email-and-sign-in)) |
| Two-step login for admins and institutions | ✅ Required for every admin and institution member ([ADR 0013](decisions/0013-two-step-login.md)) | No |
| Dependencies | ⚠️ No critical advisories; 18 lower ones from the wallet kit, browser only ([details](../SECURITY.md#dependencies)) | Reviewed at launch |
| Institution business continuity | ✅ Team management and risk list; the two-member rule for mainnet is proposed | Strongly advised |
| Incident response and on-call | ⚠️ Plan adopted; roster, paging and team exercise pending | Strongly advised |
| Privacy documents | ⚠️ Need a lawyer's review | Strongly advised |

---

## 2. What "ready" already means

These are done and verified, not aspirational.

### 2.1 The network switch is real

Network selection is driven entirely by `NEXT_PUBLIC_STELLAR_NETWORK`
(`testnet` | `mainnet` | `custom`). Endpoints, the network passphrase, and
explorer URLs all derive from it — there are no per-environment code branches.

Verified behaviours:

- **No hardcoded network names in the UI.** All network badges render through a
  single `NetworkBadge` component derived from `activeNetwork`. Testnet shows an
  amber "Live on Stellar Testnet" badge; mainnet shows a neutral one. Previously
  two components hardcoded the string "Live on Stellar Testnet" and would have
  lied to users after cutover.
- **Mainnet RPC endpoint verified reachable.** The mainnet default shipped as
  `soroban-mainnet.stellar.org`, a host that **does not exist** — every contract
  read would have failed on cutover day. It is now `mainnet.sorobanrpc.com`,
  confirmed healthy through the Stellar SDK, and a regression test asserts both
  network profiles point at reachable hosts.
- **CSP already permits mainnet endpoints** (`horizon.stellar.org`,
  `mainnet.sorobanrpc.com`), so the switch will not be blocked by
  Content-Security-Policy.
- **Explorer links follow the network** — mainnet correctly maps to
  stellar.expert's `public` path.
- **No faucet, friendbot, or test-funding code exists** anywhere in the app.

### 2.2 Unsafe configuration fails the boot

The app boots in *degraded mode* when configuration is merely **missing** — this
keeps a misconfigured deployment navigable instead of showing a white screen.

That trade-off is explicitly **not** applied to configuration that is
**dangerous**. `UnsafeConfigError` is re-thrown rather than degraded, so:

```
NEXT_PUBLIC_STELLAR_NETWORK=mainnet
NEXT_PUBLIC_CREDENTIAL_NFT_CONTRACT=<a known testnet contract>
```

**fails the boot** instead of silently serving a mainnet-labelled app backed by a
testnet contract. Both behaviours are covered by regression tests
(`tests/runtimeConfig.env.test.ts`).

This mattered: before the guard was separated from the degrade path, the above
configuration booted successfully and served the testnet contract.

### 2.3 Credentials cannot be destroyed

Enforced at the database level, verified against a live PostgreSQL 16 instance:

- `credentials.institution_id` and `credentials.student_id` are `ON DELETE RESTRICT`
- `students.auth_user_id` and `institution_users.auth_user_id` are `ON DELETE SET NULL`
  (`institutions.auth_user_id` was dropped in #308; membership lives in `institution_users`)
- A `BEFORE DELETE` trigger refuses any deletion of a `credentials` row outright
- Deleting an auth user leaves the institution and its credentials intact

```
DELETE FROM auth.users  → institution SURVIVES, credential SURVIVES, link nulled
DELETE FROM credentials → ERROR: Deleting credentials is not allowed.
                                 They are immutable business records.
```

Verification also falls back to reading the chain directly when the database
index has no row, so losing the index does not make a credential unverifiable.

### 2.4 Security findings are closed

A full audit covering all API routes, RLS, supply chain, CI/CD, secrets, and
OWASP Top 10:2025 produced ten findings. All are resolved, including:

- An **unauthenticated IPFS upload endpoint** that let anyone pin files to the
  project's Pinata account — fixed, and since removed with IPFS (review §3.11)
- An **IDOR** allowing anyone to change any user's notification settings
- **Critical and server-side dependency advisories** — fixed; what remains is
  browser-only and listed in [SECURITY.md](../SECURITY.md#dependencies)
- CSP hardened to a per-request nonce (no `unsafe-inline` for scripts)

A second internal review on 2026-12-30 found and fixed:

- **Editable profile email.** A signed-in user could change the email stored on
  their own profile, which invitations use to find accounts, and so receive
  another person's student record or team role. Browser roles can now only read
  the database (migration `20270101000000`).
- **API keys** could be created and revoked by read-only members.
- **The public issuer list** could show a suspended institution as verified on
  the first visit after a quiet period. It is now at most a minute old.
- Smaller fixes: search terms in database filters, names in emails, formulas in
  the CSV export, the contents of uploaded files, and a suspension that a wallet
  change could clear.

These were internal reviews. They do not replace an independent one.

Verified clean and re-checked: row level security on all 18 tables, no secrets in git history,
no XSS sinks, no SQL injection surface, no `pull_request_target` in CI.

---

## 3. Hard blockers

These must be resolved before mainnet.

### 3.1 Independent smart-contract audit — **scope documented, engagement pending**

The `AcrediaCredential` Soroban contract has never been reviewed by an
independent third party. Its own tests pass, but self-testing does not establish
that authorization, TTL handling, and upgrade paths are safe when real
credentials and real money are involved.

On testnet a contract bug costs nothing. On mainnet it is permanent.

The audit scope is now formally documented in
[contracts/THIRD_PARTY_AUDIT.md](../contracts/THIRD_PARTY_AUDIT.md), covering:
authorization model, TTL and archival, `batch_issue_credential` semantics,
`upgrade`/`migrate` gating, and economic/DoS surface.

**Required to clear this blocker:** a written third-party report published in
`contracts/`, critical/high findings fixed and re-reviewed, and the audited
commit tagged for the mainnet deploy.

### 3.2 Contract owner key custody — **decided, rehearsal pending**

The custody mechanism is now decided and documented in
[docs/owner-key-custody.md](./owner-key-custody.md).

**Summary**: Stellar account-level multisig (2-of-3 threshold). No contract
change is required — the existing `transfer_owner` / `accept_owner` two-step
handover in `contracts/src/lib.rs` is used for the transfer. For a new mainnet
contract the multisig account is simply named in the constructor.

**Remaining gate before mainnet**: the transfer must be rehearsed on testnet,
start to finish, with the commands recorded. See §4 of
[docs/owner-key-custody.md](./owner-key-custody.md) for the step-by-step
procedure.

### 3.3 Credential TTL / keeper strategy — **code verified; deployment and rehearsal pending**

The daily 02:00 UTC keeper now enumerates chain token IDs, including revoked
credentials, in rotating pages of 50. It reads each entry's TTL, bumps entries
near expiry, submits sequentially with the configured network/signer, retries
failed IDs, reconciles the database count, and records outcomes/cursor in
`cron_run_log`. It reports failed/partial states and exposes the latest run in
`/api/admin/stats`. A run is marked unhealthy above 4,500 credentials.

**Measured 2026-11-21** ([mainnet-latency baselines](./testing/mainnet-rpc-baselines.md), #314):
a bumped credential lives **~180 days**, not a year (the network clamps the
contract's bump to `max_entry_ttl`); a new one starts with ~120. A keeper step takes
p50 4.0 s / p95 6.4 s, so a run stops starting new bumps after 240 s and the next
one resumes there. It bids the network's p90 inclusion fee, and also renews the
contract's own instance and code (**~92 XLM/year**, [deploy cost](./testing/deploy-cost.md)),
which nothing else does. Above 4,500 credentials the
one-transaction-per-credential design cannot keep up; a batched
`ExtendFootprintTTL` keeper (up to 200 credentials per transaction) can. Storage
rent, not transactions, is the cost: **~0.31 XLM per credential per year**
(31k XLM/year at 100k credentials).

**Today:** the keeper is scheduled on the testnet deployment, with its own funded
account. Testnet storage rent is far above mainnet's, so there it may report
`too_expensive` ([deploy cost](./testing/deploy-cost.md)).

**Remaining before mainnet:** a funded mainnet account; an independent alert for
missed runs, failures and low balance; a recorded sweep and a rehearsal of
restoring an archived entry; and a batched keeper before 4,500 credentials. See
the [keeper runbook](./ops/ttl-keeper-runbook.md).

### 3.4 Rate limiting and RPC — **testnet done, mainnet to set up**

**Redis.** Rate limits are shared between server instances through Upstash Redis.
It is connected on the testnet deployment, and `/api/health` reports it. On
mainnet the app **refuses to start** without `UPSTASH_REDIS_REST_URL` and
`UPSTASH_REDIS_REST_TOKEN`, unless someone sets
`RATE_LIMIT_ALLOW_IN_MEMORY_ON_MAINNET=true` and accepts the risk. Admins can check
it live at `GET /api/admin/rate-limit-health`.

To do: create a separate Redis database for mainnet, sized for real traffic, and
test what happens when it is down.

**RPC.** The public mainnet RPC is not enough: at only 2 verifications per second
it refused 44% of them with HTTP 429 ([measurements](./testing/mainnet-rpc-baselines.md)).
Verification that is not cached took 985 ms (p50) and 1.31 s (p95).

To do: a provider with an agreed rate limit as the main RPC, and a second,
independent one in `SOROBAN_RPC_FALLBACK_URLS`.

### 3.5 Background jobs, email and sign-in

- **Background jobs.** Blockchain sync and email notices run every 15 minutes
  ([ADR 0014](./decisions/0014-background-jobs-and-alerts.md)). On a paid plan they
  can run every minute. Emails need a provider to be set
  ([email configuration](./ops/email-configuration.md#6-credential-notices-and-alerts)).
- **Email.** Invitations are the only way in for institutions and students, so
  they must arrive. That needs custom SMTP and a domain with SPF, DKIM and DMARC
  ([email configuration](./ops/email-configuration.md)).
- **Sign-in settings.** The mainnet Supabase project needs authenticator apps (TOTP)
  turned on and the same password rules as `frontend/supabase/config.toml`. Without TOTP, no admin or institution can sign in.
- **Hosting.** Mainnet needs a paid hosting plan, its own domain and its own
  Supabase project.

---

## 4. Strongly advised before mainnet

Not strictly blocking, but each is a real operational risk.

### 4.1 Institution business continuity — **self-service shipped; mainnet rule proposed**

Institutions no longer depend on a single point of contact by default (#307,
[ADR 0006](./decisions/0006-institution-member-continuity.md)):

- **Self-service team management.** An institution's owners invite, re-role
  and remove members from **Team** in the console (`/dashboard/team`) with no
  Acredia admin. Roles: owner, issuer, viewer. Invitations go straight to the
  invitee's inbox and are never shown to the inviter.
- **The last owner, or the last member who can issue, cannot be removed or
  demoted.** A database function enforces this inside one locked transaction.
  Account erasure is the one path that cannot be blocked; it asks the last
  issuer for explicit confirmation and is audited.
- **Visible risk.** A persistent console banner shows while fewer than two
  members can issue; the first owner is prompted to invite a second member on
  activation; admins get a continuity-risk list fed by live membership and the
  erasure audit signal.
- Erasing one member no longer suspends an institution others can still run.

**Proposed for mainnet** (ADR 0006 §4, awaiting acceptance): Acredia does not
authorize an institution's wallet on mainnet until it has two active members
with issuing rights, unless an exception is recorded in the authorization
request.

**Not covered by Acredia:** issuing also needs the institution's Stellar
main wallet, or a staff wallet that the main wallet added
([ADR 0015](decisions/0015-staff-wallets.md)). Staff wallets let several people
issue without sharing a key, but only the main wallet can add or remove them, so
a second member must be able to sign with it too. That custody is the
institution's own responsibility.

### 4.2 Incident response — **plan adopted; staffing and tooling pending**

The plan is in [docs/ops/incident-response.md](./ops/incident-response.md)
(#306). It decides:

- **Roles and on-call**: Incident Commander, owner-key holders,
  communications lead and scribe; a weekly primary/secondary rotation with a
  defined escalation path. The roster lives in the internal security registry,
  alongside the owner-key holders, not in this public repo.
- **Severity levels** SEV1–SEV4, grounded in this product: owner key
  compromise and a fraudulent issuer are SEV1; verification outages and
  credentials nearing on-chain expiry are SEV2.
- **The emergency levers and who may pull them**, including an explicit
  `pause()` decision path. The guardian key can pause alone; otherwise the IC
  and one owner-key holder decide and two holders sign on mainnet. Pause blocks
  institutions from issuing **and revoking** but does not limit the owner, so it is the wrong tool against a single fraudulent issuer or a
  compromised owner key. Four new contract tests lock that behaviour in.
- **User communication**: a pinned GitHub `incident` issue as the public
  record, next to the automatic `/status` page, direct email to institutions, and stated
  update cadences and promises.
- **Post-incident review**: blameless, within five business days, under
  `docs/incidents/`.

A first desk-check exercise ([fraudulent issuer](./incidents/exercises/2026-10-17-fraudulent-issuer-tabletop.md))
ran the plan against the code. It fixed a misleading `pause()` doc comment and
the raw error institutions saw while paused, and recorded the open gaps below.

**Remaining before mainnet** (plan §11): on-call roster recorded; a paging
tool wired to the runbook and keeper alerts; on-chain event monitoring for
owner events; and a tabletop with the real
on-call team. The status page (`/status`) and a private channel for security
reports ([SECURITY.md](../SECURITY.md)) are in place.

---

## 5. The cutover procedure

Once every blocker above is cleared:

1. **Deploy the contract to mainnet** with the audited source.
   ```bash
   ./scripts/build-wasm.sh   # in contracts/; expect ~31 XLM, re-quote first
   stellar contract deploy --network mainnet --source <funded-mainnet-account> ...
   ```
2. **Check the owner** with `get_owner` right away. The constructor must have
   named the multisig account from §3.2, not a developer's key. If it is wrong,
   deploy again before anything is issued.
3. **Start with an empty `credentials` table.** A new contract numbers its
   tokens from 1 again, so rows left from another contract would claim numbers
   the new one is about to give out. Saving a credential whose number is already
   taken is refused with `token-conflict`. Use a separate Supabase project for
   mainnet, and check:
   ```sql
   -- Must be 0 before the first mainnet credential is issued.
   select count(*) from public.credentials;
   ```
4. **Set production environment variables** (Vercel → Production → Redeploy):
   ```
   NEXT_PUBLIC_STELLAR_NETWORK=mainnet
   NEXT_PUBLIC_CREDENTIAL_NFT_CONTRACT=<mainnet contract id>
   NEXT_PUBLIC_CREDENTIAL_REGISTRY_CONTRACT=<mainnet contract id>
   NEXT_PUBLIC_CREDENTIAL_NFT_CONTRACT_ID=<mainnet contract id>
   NEXT_PUBLIC_SOROBAN_RPC_URL=<paid provider>
   SOROBAN_RPC_FALLBACK_URLS=<second provider>
   UPSTASH_REDIS_REST_URL=...
   UPSTASH_REDIS_REST_TOKEN=...
   ```
   `NEXT_PUBLIC_*` values are compiled into the bundle — **a redeploy is
   mandatory**, not optional.
5. **Confirm the boot guard works for you, not against you.** If a testnet
   contract id is left in place the deployment will fail to boot. That is
   intended.
6. **Verify after deploy:**
   - Network badges read "Live on Stellar Mainnet" everywhere
   - Admin console reports rate limiter mode `distributed`
   - Issue one credential end-to-end and verify it publicly
   - Explorer links resolve on `stellar.expert/explorer/public`
7. **Keep testnet running** as a staging environment. Do not repurpose it.

---

## 6. What does *not* change at cutover

- Database schema and RLS — Supabase is network-agnostic. The data does not
  move: mainnet starts with no credentials (step 3)
- Private credential storage (Supabase Storage)
- Authentication, provisioning, and invitations
- The public verification flow

Only the ledger, the contract addresses, and the owner key custody change.

---

## 7. How to read this document

This is a live status document, not marketing. If you are evaluating Acredia:

- **Testnet:** the app works end to end. Use it with test data, not with real
  student records.
- **Mainnet:** not yet. The blockers in §3 are real and stated deliberately.

If a blocker here is resolved, update the table in §1 in the same change.
