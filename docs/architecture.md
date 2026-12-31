# Acredia: architecture

How Acredia is put together, what each part is responsible for, and how data moves when a credential is **issued**, **verified** or **revoked**.

> Acredia runs on **Stellar testnet**. Moving to mainnet is a configuration change, but not only that: see [mainnet-readiness.md](mainnet-readiness.md).

**Contents:** [1. Overview](#1-component-overview) · [2. Layers](#2-layers) · [3. Trust model](#3-trust--security-model) · [4. Data flows](#4-data-flows) · [5. Smart contract](#5-the-smart-contract-summary) · [6. Configuration](#6-environments--configuration) · [7. Wallets](#7-wallet-integration) · [8. Database](#8-database) · [9. Background jobs](#9-background-jobs)

---

## 1. Component overview

```mermaid
flowchart TB
    subgraph People
        V["Verifier<br/>no account"]
        ST["Student<br/>invited by email"]
        IN["Institution staff"]
        AD["Acredia admin"]
    end

    subgraph Browser
        PUB["Public pages<br/>/verify · share link · /issuers · /status"]
        CON["Console<br/>/dashboard · /admin"]
        W["Stellar wallet<br/>holds the signing key"]
    end

    subgraph Vercel["Next.js server (Vercel)"]
        PX["Proxy<br/>CSP nonce, session refresh"]
        API["API routes<br/>guards, validation, rate limits"]
        CRON["Scheduled jobs<br/>sync, emails, retention, TTL keeper"]
    end

    subgraph Supabase
        AUTH["Auth"]
        DB[("Postgres<br/>row level security")]
        STO[("Private document storage")]
    end

    RED[("Upstash Redis<br/>rate limits, status cache")]

    subgraph Stellar
        RPC["Soroban RPC"]
        SC["AcrediaCredential contract"]
    end


    V --> PUB
    ST --> CON
    IN --> CON
    AD --> CON
    PUB --> PX
    CON --> PX
    PX --> API
    CON <-->|"asks for a signature"| W
    CON -->|"signed transaction"| RPC
    API --> AUTH
    API --> DB
    API --> STO
    API --> RED
    API -->|"reads"| RPC
    CRON --> DB
    CRON -->|"extends storage life"| RPC
    RPC --> SC
```

| Component | Technology | Responsibility |
|---|---|---|
| **Web app** | Next.js 16 (App Router), React 19, Tailwind CSS 4 | Public pages, the console for all three roles, and the API routes. |
| **Sign-in** | Supabase Auth, session in a cookie | Email and password, plus an authenticator code for admins and institution staff. There is no public sign-up: admins invite institutions, institutions invite students. See [auth-flow.md](auth-flow.md). |
| **Wallet** | Stellar Wallets Kit | Signs transactions in the browser. Acredia never sees a private key. See [§7](#7-wallet-integration). |
| **Smart contract** | Rust, Soroban SDK 26 | The source of truth: who may issue, what was issued, what is revoked or expired. |
| **Database** | Supabase Postgres with row level security | Accounts, rosters, the credentials' private content, and an index of what is on-chain. |
| **Document storage** | Supabase Storage, private bucket `credential-documents` | Uploaded documents, opened only through links that expire after 5 minutes. |
| **Redis** | Upstash | Rate limits shared by all server instances, and a short-lived cache of on-chain status. |
| **Scheduled jobs** | `frontend/src/app/api/cron/jobs` | Every 15 minutes: copies contract events into the database (`src/lib/indexerRun.ts`), sends waiting emails (`src/lib/emailQueue.ts`) and removes old history. |
| **Error reports** | `frontend/src/lib/errorReports.ts` | Saves server errors with private details removed and emails administrators about new ones. |

---

## 2. Layers

1. **Presentation.** One console (`ConsoleShell` and `src/lib/consoleNav.ts`) that shows each role its own menu, plus the public pages. Admins work at `/admin`; `/dashboard` sends them there ([ADR 0001](decisions/0001-single-admin-console.md)).
2. **Application.** API routes do everything that needs trust: invitations, linking wallets, storing documents, confirming what was issued, status checks and share pages. Server secrets never reach the browser.
3. **Blockchain.** The `AcrediaCredential` contract decides who may issue and what is valid.
4. **Storage.** The credential and its document stay private. Only a hash goes on-chain, with the issuer, the dates and, if there is one, the student's wallet. The document's own SHA-256 is written inside the credential, so the on-chain hash covers it too.
5. **Data.** Postgres holds the private content and an index for lists and search. Row level security limits every signed-in person to the rows they may see.

---

## 3. Trust & security model

- **The chain decides, not the database.** Status checks read the contract. A share page hashes the stored credential again and compares it with the on-chain hash, so editing a database row cannot make a credential verify.
- **Only a hash goes on-chain.** No name, no degree and no link to them.
- **A token ID shows status only.** The holder's name, the content and the document are visible only through the holder's share link (`/credentials/<share_token>`), which contains a random ID.
- **Issuing is approved by the contract owner.** Only the owner can call `authorize_issuer`; only authorized wallets can issue; an institution can revoke only its own credentials, and only while authorized. An authorized institution can let its staff sign with **their own wallets** ([ADR 0015](decisions/0015-staff-wallets.md)): the contract records which wallet signed, and a staff wallet can revoke only what it issued. The owner can revoke any credential, but that is recorded as a different event and shown to verifiers as a platform revocation ([ADR 0004](decisions/0004-owner-credential-revocation-override.md)).
- **Roles are decided on the server.** What the browser shows never grants access. API routes and row level security do.
- **The browser never writes to the database.** Its database roles can only read; every change goes through a server route that checks the caller first.
- **Staff need two steps to sign in** ([ADR 0013](decisions/0013-two-step-login.md)). The API routes and the database both refuse a session that only gave a password.
- **Students come in by invitation only** ([ADR 0011](decisions/0011-invite-only-student-accounts.md)), and a wallet is optional for them ([ADR 0012](decisions/0012-optional-student-wallet.md)).
- **Every page has a strict content security policy** with a fresh nonce per request ([ADR 0007](decisions/0007-csp-nonce-on-every-page.md)).

The [codebase review of October 2026](reviews/2026-10-29-codebase-review.md) lists what was found and planned at that time.

---

## 4. Data flows

### 4.1 Before the first credential

1. An Acredia admin creates the institution. Its contact gets an email invitation, sets a password and sets up two-step login.
2. The institution connects its Stellar wallet and **signs a short message** to prove that it controls it.
3. The contract owner authorizes that wallet on-chain (`authorize_issuer`) from the admin console. The server checks the transaction before it marks the institution as verified.
4. The institution adds its students, one by one or from a CSV file, and invites them by email.
5. **If several people issue,** each links their own wallet by signing a message (`/api/institution/staff-wallets`), and an owner adds it on the Team page with the main wallet (`add_operator`). The database only says whose wallet it is. Whether it may issue is read from the contract every time.

### 4.2 Issue a credential

```mermaid
sequenceDiagram
    actor I as Institution
    participant B as Browser
    participant S as Acredia server
    participant W as Wallet
    participant C as Contract

    I->>B: Choose a student, fill in the form, add the document
    B->>S: Upload the document
    S-->>B: Its private path and SHA-256
    B->>B: Build the credential and hash it
    B->>W: Ask to sign issue_credential
    W-->>B: Signed transaction
    B->>C: Submit
    C-->>B: Token ID
    B->>S: Confirm the token ID and transaction
    S->>C: Read the transaction from Stellar
    S->>S: Save only if it matches the credential
    S-->>I: Issued
```

1. The institution picks a student from its own list and fills in the form. The document (PDF or image, up to 10 MB) goes to private storage (`POST /api/institution/documents`).
2. The browser builds a W3C Verifiable Credential in the Open Badges 3.0 format and computes a SHA-256 over its [canonical form](verifiable-credentials.md#5-canonicalization--the-on-chain-hash).
3. The institution's wallet signs `issue_credential(student, issuer, credential_hash, expires_at)`. `student` is the wallet the student linked, or nothing. A staff wallet signs `operator_issue` instead, which also names the wallet that signed. The contract checks the issuer, refuses a duplicate hash and returns a `token_id`.
4. The server reads the transaction from Stellar, checks that it issued exactly this credential, and saves the content, the document's path and a random share token.

**Many at once:** a CSV file is checked row by row first. The good rows are sent in transactions of up to 20 credentials (`batch_issue_credential`, or `operator_batch_issue` from a staff wallet), and each row gets its own result.

### 4.3 Verify a credential

**By token ID: status only.**

1. Anyone opens `/verify` and types a token ID, follows a link or scans a QR code. No account is needed.
2. The server reads `get_credential`, `is_revoked` and `is_authorized_issuer` from the contract. The unchanging part is cached for 4 hours, revocation and authorization for 45 seconds.
3. The page shows the issuer, the dates and **valid**, **revoked** or **expired**. It says nothing about the holder.
4. An entry with hashed identifiers goes to `verification_logs` and is deleted after 90 days.

**By share link: the details.**

1. The holder shares `/credentials/<share_token>`.
2. The server reads the status and hash from the chain, hashes the stored credential again and compares them. If the credential names a wallet, it must be the one on-chain. Only then are the details shown, and only fields that the hash covers.
3. The viewer's browser can open the document through a link that lasts 5 minutes, and checks its SHA-256.

**When Stellar cannot be reached,** the server tries the RPC addresses in `SOROBAN_RPC_FALLBACK_URLS`. If none answers, it shows the last known answer, clearly dated and never as "verified", or says that it cannot check right now.

### 4.4 Revoke a credential

1. The institution that issued it connects its main wallet and signs `revoke_credential(token_id, issuer)`. The staff wallet that issued it can also revoke it, with `operator_revoke`.
2. The contract marks the credential as revoked. It stays readable, so verifiers see "revoked" and not "not found".
3. The server checks the chain and updates the database. Verifiers see it within about 45 seconds.

---

## 5. The smart contract (summary)

`AcrediaCredential` is one contract, in [`contracts/src/lib.rs`](../contracts/src/lib.rs). The [contract README](../contracts/README.md) has every function, event and error.

- **Ownership and upgrades:** the owner is set when the contract is deployed (`__constructor`). Ownership moves in two steps (`transfer_owner`, `accept_owner`, or `cancel_owner_transfer`). An upgrade must be announced on-chain about 7 days before it can run (`propose_upgrade`, `upgrade`, `cancel_upgrade`).
- **Emergency stop:** the owner can `pause` and `unpause`. A separate guardian key can only pause ([ADR 0010](decisions/0010-emergency-controls.md)).
- **Issuers:** `authorize_issuer`, `revoke_issuer`, `is_authorized_issuer`, and a public name and link with `set_issuer_profile`.
- **Staff wallets:** `add_operator`, `remove_operator`, `get_operators`, and `operator_issue`, `operator_batch_issue`, `operator_revoke` for staff who sign with their own wallet ([ADR 0015](decisions/0015-staff-wallets.md)). The contract now on testnet is older and does not have them. The app asks the contract, and shows staff wallets only where it has them.
- **Credentials:** `issue_credential`, `batch_issue_credential`, `revoke_credential`, `admin_revoke_credential`, `get_credential`, `verify_credential` (by hash), `is_revoked`, `credential_status`, `total_credentials`.
- **Storage life:** data on Stellar expires unless someone extends it. Anyone can call `bump_credential`; the daily keeper does it for all credentials ([§9](#9-background-jobs)).

---

## 6. Environments & configuration

Settings are environment variables, read and checked in `frontend/src/lib/runtimeConfig.ts`. The full list with explanations is [`frontend/.env.local.example`](../frontend/.env.local.example).

- `NEXT_PUBLIC_STELLAR_NETWORK` (`testnet`, `mainnet` or `custom`) is the one switch for the network. Addresses, passphrase and explorer links follow from it.
- `NEXT_PUBLIC_*` values are built into the browser bundle: change them, then **build and deploy again**. They must never hold a secret.
- Server only: `SUPABASE_SERVICE_ROLE_KEY`, `VERIFICATION_LOG_HASH_SECRET`, `ADMIN_EMAIL_ALLOWLIST`, `CRON_SECRET`, `TTL_KEEPER_ACCOUNT_SECRET`, `UPSTASH_REDIS_REST_TOKEN`, `RESEND_API_KEY`.
- **Missing** settings leave the app usable where possible. **Dangerous** ones stop it: for example mainnet with a known testnet contract, or mainnet without Redis.

See [mainnet-readiness.md](mainnet-readiness.md) for what must happen before mainnet and how to switch.

---

## 7. Wallet integration

Acredia connects through [Stellar Wallets Kit](https://github.com/Creit-Tech/Stellar-Wallets-Kit)
(MIT, listed in the [official Stellar wallet-integration docs](https://developers.stellar.org/docs/build/apps/wallet-integration)),
which covers Freighter, xBull, Albedo, Rabet, Lobstr, Hana, Klever, OneKey
and Bitget. The supported-wallet matrix, including which wallets can sign
messages, is in the [README](../README.md#supported-wallets).

### The signing seam

Contract calls take a **signer**, not an address (ACREDIA-STELLAR#3).
`src/lib/contracts.ts` builds, simulates and submits Soroban transactions; who
holds the key is a separate concern:

```ts
export interface StellarSigner {
    readonly address: string;
    signTransaction(xdr: string, opts: { networkPassphrase: string }): Promise<string>;
    signMessage?(message: string, opts: { networkPassphrase: string }): Promise<string>;
}
```

The implementations, in `src/lib/stellarSigner.ts` unless noted:

| Signer | Used by |
| --- | --- |
| `createWalletSigner` (`src/lib/wallet/signer.ts`) | The browser. The only bridge from the wallet layer to this interface. |
| `createKeypairSigner` | Tests, and any future server-side keeper or relayer. Signs locally — no prompt, no extension. |
| `createE2eSigner` (`src/lib/e2eLedger.ts`) | The Playwright suite. |
| `createReadOnlySigner` | Contexts that must name an address but hold no key. Throws rather than returning an unsigned transaction. |

`contracts.ts` previously imported `signTransaction` from
`@stellar/freighter-api` at line 1, which cost three things:

- **`invokeContractMethod` was untestable.** Reaching it meant stubbing a browser
  extension, so `contracts.test.ts` could only cover the pure helpers around it —
  leaving the build → simulate → sign → submit → confirm sequence unexercised.
  It is now covered end-to-end in
  [`tests/contractsInvoke.test.ts`](../frontend/tests/contractsInvoke.test.ts)
  with a keypair signer and a stubbed RPC.
- **Six duplicated E2E forks.** Every exported function opened with a
  `getE2eState()` early return that re-implemented the logic it was bypassing —
  authorization checks in three places, token-id sequencing in two. Two
  implementations of the same rules, only one of them real. They now collapse
  into `src/lib/ledgerGateway.ts`: one execution boundary chooses the real
  implementation or fake ledger for all six operations. `contracts.ts` has no
  fake-signer branches. Test state and fake authorization live in `e2eLedger.ts`.
- **Server-side signing was impossible** without editing the module.

Read-only functions (`getContractOwner`, `isAuthorizedIssuer`) deliberately keep
taking a plain address. They only simulate, and one caller is a server API route
with no wallet at all — a signer there would be a dependency nothing could
satisfy. They use the same ledger gateway as writes. A fake read result of `false` is
preserved; only `null` means that the real implementation should run.

`contracts.ts` now imports no wallet SDK and never calls `getE2eState`; both are
asserted in
[`tests/e2eLedger.test.ts`](../frontend/tests/e2eLedger.test.ts).

### Why there is an adapter

Acredia previously supported exactly one wallet, and the reason was structural:
`@stellar/freighter-api` was imported directly in three separate layers — the
connection context, the contract-signing helper, and the wallet claim page of the time. Adding
a second wallet meant touching all three, so it never happened, and
single-wallet lock-in became an adoption ceiling for a product whose whole
promise is universal, lifelong access (ACREDIA-STELLAR#272).

The fix is a boundary, not just a library swap:

```
contracts.ts ──► StellarSigner  (src/lib/stellarSigner.ts)
                      ▲   ▲
                      │   └── createKeypairSigner / createE2eSigner
                      │
UI / contexts ──► createWalletSigner (src/lib/wallet/signer.ts)
                      │
                  WalletAdapter (src/lib/wallet/types.ts)
                      │
                  src/lib/wallet/index.ts    ← E2E short-circuit
                      │
                  src/lib/wallet/adapter.ts  ← the ONLY kit importer
                      │
                  @creit.tech/stellar-wallets-kit
```

`src/lib/wallet/` is the only place a wallet library may be imported.
That is enforced twice, because a convention alone is what failed the first time:

- **ESLint** — `no-restricted-imports` in `eslint.config.mjs` fails the build on
  any import of the kit or `@stellar/freighter-api` outside `src/lib/wallet/`.
- **A test** — `frontend/tests/walletBoundary.test.ts` walks the source tree and
  asserts the same thing, because a lint rule can be silenced with an inline
  disable comment and a test notices when it is.

### Capability gaps are explicit

Not every wallet implements every operation, and the kit's types do not
distinguish them: registered modules declare `signMessage`, but **Albedo and Rabet reject
it at runtime**. Linking a wallet proves ownership *by* signing a message, so
someone on one of those wallets would connect successfully and dead-end at the
final step.

`src/lib/wallet/capabilities.ts` records what each wallet can actually do, and
`useStellarAccount()` exposes it as `capabilities`, so a screen can name the
problem on connect rather than after a form is filled.
An unknown wallet id is assumed capable — a wallet added by a future kit release
should work by default, and the cost of guessing wrong is an error at signing
time rather than a wallet we decline to offer.

### Signature normalisation

Wallets disagree about what a signature *is*: base64 (most), a `Uint8Array`
(Freighter v3), or lowercase hex (Bitget). The disagreement is silent — every
shape is a plausible-looking value, so getting it wrong produces a failed
*verification* rather than a parse error, which reads to the person as "your
wallet is wrong". `normalizeSignedMessage` in `src/lib/walletOwnership.ts`
funnels all three to base64, detecting hex by shape rather than by asking which
wallet signed.

### Network selection

The kit's network comes solely from `activeNetwork` (`src/lib/stellar.ts`), never
a literal. A kit pinned to testnet while the app runs on mainnet would sign
against the wrong ledger, and the resulting "network mismatch" is the kind of
error users blame on their wallet rather than on us. An unrecognised passphrase
is rejected before initializing the Kit rather than silently changing networks.

### Silent restore never prompts

Acredia persists the chosen wallet id; the Kit separately caches the connected
address in its own storage. Restore displays a cached session. `WalletAdapter.restore()` must never open a wallet
popup: it runs without a user gesture, so a prompt there is hostile, is commonly
blocked by the browser, and for hardware wallets can leave a device waiting on
input nobody asked for. The adapter reads the cached address (`getAddress`); it does not establish
that current wallet permissions remain valid. During explicit transaction or
message signing, `fetchAddress` refreshes permissions and the selected account.
An account change rejects the operation before signature approval. Restore
never calls `fetchAddress` or `authModal`; tests enforce both paths.

### Modal accessibility

The kit's selection modal is themed from the app's CSS custom properties
(`src/lib/wallet/theme.ts`) rather than shipped with its default blue-and-grey
look — it is the screen users meet *before* deciding to trust us with a wallet.

Upstream a11y gaps are repaired in `src/lib/wallet/modalA11y.ts`, neither of
them configurable (the kit's internal `Button` takes no label prop):

1. The header's icon-only help/back/close buttons carry no accessible name — a
   **critical** axe `button-name` violation; a screen reader announced them as
   "button, button".
2. The overlay has no `role="dialog"` and no `aria-modal`, so assistive
   technology presented it as ordinary page content.

Measured with axe-core against the real modal in Chromium, before and after:
**1 critical violation → 0 violations across all axe rules**. Both repairs check
for the *absence* of the attribute, so each becomes a no-op once the kit fixes
it upstream. Acredia also wraps keyboard focus within the dialog, closes through
the Kit's own close button on Escape and restores focus to the initiating
control after the auth promise re-enables it.

### Adding a wallet

1. Register the module in `loadKit()` in `src/lib/wallet/adapter.ts` (import it
   by subpath — `@creit.tech/stellar-wallets-kit/modules/<name>` — so unused
   wallet code stays out of the bundle).
2. Add its display name to `WALLET_NAMES` in the same file.
3. Check the kit's module source for `signMessage`. If it throws, add the id to
   `NO_MESSAGE_SIGNING` in `src/lib/wallet/capabilities.ts` — the types will not
   tell you.
4. Run the per-wallet manual matrix in
   [`frontend/tests/TEST_STRATEGY.md`](../frontend/tests/TEST_STRATEGY.md#per-wallet-verification-matrix):
   signing must be re-verified per wallet, because response shapes differ.


### Wallet transport policy

The CSP explicitly permits WalletConnect HTTPS/WSS relay origins, scoped
verification frames, Albedo frames and Kit wallet icons. It retains
`frame-ancestors 'none'`, nonce-based script execution and no unrestricted
connection/frame wildcard. `walletModal.spec.ts` runs the actual Kit modal,
checks keyboard focus wrapping, Escape dismissal, focus restoration and axe,
and checks HTTP/frame requests under the production CSP using intercepted
transport responses. It does not prove a live relay session or wallet signature.
HOT Wallet is disabled until its network and browser runtime limitations are
resolved.

---

## 8. Database

Postgres on Supabase, with row level security on every table.

| Table | Holds |
|---|---|
| `profiles` | One row per account: role, name, email, notification choices |
| `institutions`, `institution_users` | Institutions, and which accounts belong to them as owner, issuer or viewer |
| `students` | One record per student **per institution** |
| `student_wallets` | The wallet a student proved by signature, if any |
| `credentials` | The private credential, its token ID, document path, share token and status |
| `verification_logs` | Privacy-safe log of status checks, kept 90 days |
| `api_keys` | Hashed API keys of institutions |
| `admin_audit_logs` | What admins did |
| `contact_messages`, `erasure_requests` | Contact form messages, and account deletion requests |
| `jobs` | Queue of emails to send |
| `app_errors` | Server errors, one row per distinct error |
| `indexer_state`, `cron_run_log`, `maintenance_runs`, `ttl_keeper_lock` | State and history of the background jobs |
| `wallet_claim_nonces` | Single-use messages for proving a wallet |
| `credential_pins` | Left over from IPFS, no longer used |

- **Migrations** are in `frontend/supabase/migrations/`, named by date. Never edit one that has been applied: add a new one with `npx supabase migration new <name>`.
- **Locally**, `npx supabase start` creates a database with every migration applied, and `npx supabase migration up --local` adds new ones.
- **On a hosted project**, run `npx supabase db push --dry-run`, check the list and the project name, then run it without `--dry-run`.
- `frontend/supabase/schema.sql` is generated from the migrations (`npm run db:schema`). Do not edit it by hand.
- `npm run db:backup` saves the `public` schema and its data. It does **not** include uploaded documents or sign-in accounts. `npm run db:restore <file>` restores it.

---

## 9. Background jobs

| Job | Runs | What it does | Today |
|---|---|---|---|
| **TTL keeper** `/api/cron/ttl-keeper` | Daily at 02:00 UTC, Vercel Cron | Extends the life of the contract and its credentials on-chain | Scheduled ([runbook](ops/ttl-keeper-runbook.md)) |
| **Retention** `/api/cron/retention` | Daily at 03:00 UTC, Vercel Cron | Deletes verification logs after 90 days and old contact messages | Scheduled ([runbook](ops/runbook.md#data-retention)) |
| **Background jobs** `/api/cron/jobs` | Every 15 minutes | Copies contract events, also those made outside the app; sends notices, with retries; removes finished jobs and runs after 30 days and errors after 90 | Vercel Schedules |

Verification reads the chain, and the app saves what it issues and revokes itself, so a late run only delays emails and changes made outside the app. Invitations and password resets do not use this queue: Supabase Auth sends those ([email configuration](ops/email-configuration.md)). Decision: [ADR 0014](decisions/0014-background-jobs-and-alerts.md).
