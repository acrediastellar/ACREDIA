<div align="center">

<img src="frontend/public/logo.png" alt="Acredia" width="104">

# Acredia

### Academic credentials that anyone can check in seconds.

Universities issue degrees and certificates that are recorded on [Stellar](https://stellar.org).
Students share them with a link. Employers check them for free, without an account.

[![CI](https://github.com/acrediastellar/ACREDIA/actions/workflows/ci.yml/badge.svg)](https://github.com/acrediastellar/ACREDIA/actions/workflows/ci.yml)
[![License: source available](https://img.shields.io/badge/license-source--available-0a2540)](LICENSE)
![Network: Stellar testnet](https://img.shields.io/badge/network-Stellar_testnet-b45309)
![Next.js 16](https://img.shields.io/badge/Next.js-16-0a2540)
![Soroban contract in Rust](https://img.shields.io/badge/contract-Soroban_(Rust)-0a2540)

[**Open the live app**](https://acredia.vercel.app) · [How to run](#run-it-on-your-computer) · [Screenshots](#screenshots) · [How it works](#how-it-works) · [Smart contract](#smart-contract) · [Architecture](#architecture) · [Documentation](#documentation)

<a href="https://youtu.be/k934mjH-7aA"><img src="docs/media/demo-preview.webp" alt="Preview of the demo: a university signs a new degree, it is recorded on Stellar, and an employer opens the student's link and sees that it is verified" width="860"></a>

[**Watch the full demo on YouTube**](https://youtu.be/k934mjH-7aA) (3:42, with narration)

*Recorded in the real app, with real transactions on the Stellar testnet. The people and institutions are fictional.*

</div>

> [!IMPORTANT]
> **Testnet only.** Everything on this page works and is tested, but Acredia is not on the Stellar mainnet yet,
> and the smart contract has had **no independent audit**. Do not use it for real degrees yet.
> [What is not finished](#what-is-not-finished) lists the gaps.

## Contents

[The problem](#the-problem) · [Who it is for](#who-it-is-for) · [The solution](#the-solution) · [Why Stellar](#why-stellar) · [Screenshots](#screenshots) · [How it works](#how-it-works) · [Run it on your computer](#run-it-on-your-computer) · [Smart contract](#smart-contract) · [Architecture](#architecture) · [Supported wallets](#supported-wallets) · [API and widget](#api-and-widget) · [Security and privacy](#security-and-privacy) · [Testing](#testing) · [Roadmap](#roadmap) · [Repository](#repository) · [Documentation](#documentation) · [Contributing](#contributing) · [License](#license)

## The problem

A degree takes years to earn. A copy of it takes seconds to change.

- **Employers cannot tell.** A PDF or a scan proves nothing. The only way to be sure is to ask the university.
- **Universities answer the same question again and again,** by email and by phone, for every former student.
- **Students wait,** and depend on an office that may be slow, closed or gone.

## Who it is for

| Who | What they do in Acredia | Needs an account? | Needs a wallet? |
|---|---|:---:|:---:|
| **Institutions** | Keep a student list, issue credentials one by one or from a CSV file, revoke mistakes | Yes, invited by Acredia | Yes |
| **Students** | See their credentials, share a link or a QR code, download the file | Yes, invited by their institution | No, optional |
| **Employers and other verifiers** | Open the link and read the result | No | No |
| **Acredia admins** | Check institutions, authorize their wallets, pause the contract in an emergency | Yes | Yes |

## The solution

| Problem | What Acredia does |
|---|---|
| A document can be edited | A fingerprint (SHA-256 hash) of the credential is stored on Stellar. Change one letter and it no longer matches |
| Anyone can claim to be a university | Only wallets that an Acredia admin authorized in the contract can issue |
| A credential was issued by mistake | The institution revokes it, and every later check shows it as revoked |
| Checking takes days | The share page compares the credential with the blockchain in seconds |
| Student data must stay private | Names, grades and documents never go on the blockchain |

**What makes it different**

- **The blockchain decides, not our database.** Editing a row in the database cannot make a credential verify.
- **Students need no crypto.** They get an email invitation and set a password. A wallet is [optional](docs/decisions/0012-optional-student-wallet.md).
- **Acredia never holds an institution's key.** Staff sign in their own wallet.
- **A token ID alone reveals no personal details.** It shows only the status. The student's own link shows the rest.
- **It uses open standards.** Credentials follow the W3C Verifiable Credentials model and the Open Badges 3.0 format. They do not carry a signed proof yet; see [the roadmap](#roadmap).

## Why Stellar

- **Fast.** A transaction is confirmed in seconds, so the registrar sees the result right away.
- **Cheap enough for whole classes.** One transaction can issue up to 20 credentials. The [measured costs](docs/testing/deploy-cost.md) are in the documentation.
- **Contract accounts and rules are built in.** The [Soroban](https://developers.stellar.org/docs/build/smart-contracts/overview) contract enforces who may issue and revoke, not our server.
- **Public.** Anyone can look up the contract, the issuer and each transaction in an independent explorer.

## Screenshots

**The page an employer sees.** The status comes from the contract on Stellar and is at most 45 seconds old.

<img src="docs/media/share.webp" alt="A shared credential page with a green Credential Verified banner, for Maya Ortiz, Bachelor of Science, Larkmoor University" width="100%">

| Issue a credential | The student list |
|---|---|
| <img src="docs/media/issue.webp" alt="The form to issue a credential, with a student chosen"> | <img src="docs/media/students.webp" alt="The student list of an institution, with invited and active students"> |
| **Issued credentials, with revoke** | **Analytics** |
| <img src="docs/media/issued.webp" alt="List of issued credentials with View on Stellar and Revoke buttons"> | <img src="docs/media/analytics.webp" alt="Charts of credentials issued and checked in the last 12 months"> |
| **A student's credentials** | **Admin: institutions** |
| <img src="docs/media/student.webp" alt="A student's credentials with QR code, public page, copy link and download buttons"> | <img src="docs/media/admin-institutions.webp" alt="The admin list of institutions with their status and wallet"> |

**On a phone:** the home page, a student's credentials, a shared credential, and a check by token ID.

<img src="docs/media/phone.webp" alt="Four phone screens: home page, My credentials, a verified shared credential, and a check by token ID" width="100%">

<details>
<summary>Home page</summary>

<img src="docs/media/home.webp" alt="The Acredia home page: Credentials anyone can check, anywhere" width="100%">

</details>

## How it works

1. **An admin authorizes the institution.** Acredia invites the institution and checks who it is. An admin then signs a transaction that lets its wallet issue.
2. **The institution adds its students,** one by one or from a CSV file, and emails them invitations. Students cannot sign up on their own.
3. **The institution issues.** The browser builds the credential and its hash, and a staff member signs in their wallet. The contract stores the hash. The credential and its document stay in private storage.
4. **The student shares** a link or a QR code.
5. **Anyone checks.** The server reads the contract, hashes the stored credential again and compares the two.

```mermaid
sequenceDiagram
    participant I as Institution
    participant W as Its wallet
    participant A as Acredia server
    participant S as Stellar contract
    participant E as Employer
    I->>A: Store the document (private)
    I->>W: Ask for a signature
    W-->>I: Signed transaction
    I->>S: Issue: hash, issuer, dates
    I->>A: Save the credential
    A->>S: Confirm it was issued
    E->>A: Open the student's link
    A->>S: Read status and hash
    A->>A: Hash the stored credential, compare
    A-->>E: Verified, revoked, expired or not found
```

**When you issue many at once,** every row of the file is checked first, and rows with problems are left out. You then sign once for each group of up to 20. Credentials from a file have no document attached.

**If Stellar cannot be reached,** the page never says "verified". It shows the last known status with its date, or says that it cannot check right now.

## Run it on your computer

You need [Node.js](https://nodejs.org) 22 or newer, and Docker. You do not need Rust: the app uses our contract on the testnet.

```bash
git clone https://github.com/acrediastellar/ACREDIA.git
cd ACREDIA/frontend
npm ci
npx supabase start                    # local database, sign-in and email catcher
cp .env.local.example .env.local
```

`supabase start` prints a URL and two keys. Put them in `.env.local`:

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `http://127.0.0.1:54321` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | the anon (publishable) key |
| `SUPABASE_SERVICE_ROLE_KEY` | the service role (secret) key. Never publish it |
| `ADMIN_EMAIL_ALLOWLIST` | the email address you will use as admin |

```bash
npm run dev                           # http://localhost:3000
```

**Create the first admin**

1. Open Supabase Studio at http://127.0.0.1:54323 and add a user with that email address and a password.
2. Run this in its SQL editor, with your address:

   ```sql
   insert into public.profiles (id, email, role)
   select id, email, 'admin' from auth.users where email = 'you@example.com'
   on conflict (id) do update set role = 'admin';
   ```
3. Sign in at http://localhost:3000/auth/admin-login, and set up [two-step login](docs/decisions/0013-two-step-login.md) with an authenticator app when asked.

Emails that the app sends locally, such as invitations, are caught at http://127.0.0.1:54324.

**To authorize institutions and issue,** you must own the contract. [Deploy your own](contracts/README.md) and put its ID in `.env.local`. Every variable is explained in [`.env.local.example`](frontend/.env.local.example).

## Smart contract

One contract, `AcrediaCredential`, written in Rust with Soroban.

| | |
|---|---|
| **Network** | Stellar testnet. Not on mainnet |
| **Contract** | [`CCHPRXMXPLESINFFWNEE2NJLCS5CZXDCBQ46AURMCKWTN4CJOXN6JKGO`](https://stellar.expert/explorer/testnet/contract/CCHPRXMXPLESINFFWNEE2NJLCS5CZXDCBQ46AURMCKWTN4CJOXN6JKGO) |
| **Owner** | [`GDZDXR5QXQKH5DKXTFOFITO2NS6JWSRVEYSY4R7TWHW2J63BURMA6EUV`](https://stellar.expert/explorer/testnet/account/GDZDXR5QXQKH5DKXTFOFITO2NS6JWSRVEYSY4R7TWHW2J63BURMA6EUV) |
| **Deployed** | 30 December 2026 ([record](docs/deployments/2026-12-30-testnet.md)) |
| **Source** | [`contracts/src/lib.rs`](contracts/src/lib.rs) |

**What it stores for each credential:** a token ID, the hash, the issuer's wallet, the issue date, an optional expiry date, whether it was revoked, and the student's wallet if they had linked one.

**What it enforces**

- Only authorized issuers can issue. An issuer can revoke only its own credentials.
- The owner can revoke any credential if an issuer's wallet is stolen.
- The owner can pause the contract. A separate emergency wallet can pause it and do nothing else.
- An upgrade must be announced on-chain about 7 days before it can run.

All functions, the build and the deploy steps are in [contracts/README.md](contracts/README.md).

## Architecture

```mermaid
flowchart LR
    U["Browser<br/>public pages and console"] <-->|"asks for a signature"| W["Stellar wallet"]
    U --> N["Next.js server<br/>on Vercel"]
    N --> D[("Supabase<br/>sign-in, database,<br/>private documents")]
    N --> R[("Upstash Redis<br/>rate limits, status cache")]
    N -->|"reads status"| C["AcrediaCredential<br/>contract on Stellar"]
    U -->|"signed transactions"| C
    J["Scheduled jobs<br/>blockchain sync, emails, data retention, storage renewal"] --> D
    J --> C
```

| Part | Built with |
|---|---|
| **App** | Next.js 16, React 19, TypeScript, Tailwind CSS 4 |
| **Contract** | Rust, soroban-sdk |
| **Data** | Supabase: Postgres with row level security on all 18 tables, Auth, private Storage |
| **Wallets** | Stellar Wallets Kit |
| **Rate limits and cache** | Upstash Redis |
| **Tests** | Vitest, Playwright, axe, cargo test |

[docs/architecture.md](docs/architecture.md) describes each part, the trust model and the data flows. The reasons behind the main choices are in the [decision records](docs/decisions).

## Supported wallets

Only institutions and admins need a wallet. Acredia connects through [Stellar Wallets Kit](https://github.com/Creit-Tech/Stellar-Wallets-Kit).

| Wallet | Sign transactions | Sign a message (to link a wallet) |
|---|:---:|:---:|
| [Freighter](https://www.freighter.app/), [xBull](https://xbull.app/), [Lobstr](https://lobstr.co/), [Hana](https://hanawallet.io/), [Klever](https://klever.io/), [OneKey](https://onekey.so/), [Bitget Wallet](https://web3.bitget.com/) | Yes | Yes |
| [Albedo](https://albedo.link/), [Rabet](https://rabet.io/) | Yes | No, the wallet does not support it |

This table shows what each wallet's software supports. Tests with every real wallet are [still to be done](frontend/tests/TEST_STRATEGY.md#per-wallet-verification-matrix). HOT Wallet is switched off in this release, for the reasons in [the architecture document](docs/architecture.md#7-wallet-integration).

### Connecting on a phone

| On a phone, can you… | Today |
|---|---|
| Check a credential | Yes, in any browser |
| See and share your credentials as a student | Yes |
| Issue or revoke | Use a computer. Most of these wallets are desktop browser extensions |

WalletConnect lets staff sign with a phone wallet. It is built in and appears once `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` is set.

## API and widget

**Check a credential's status** by token ID. No key is needed:

```bash
curl https://acredia.vercel.app/api/verify/1
```

The limit is 60 requests a minute for each IP address, or 600 with an `x-api-key`. The reference is at [/docs/api](https://acredia.vercel.app/docs/api).

**Add a "Verify" button** to a careers page or an applicant tracking system:

```html
<div id="acredia-verify-widget" data-token="1"></div>
<script src="https://acredia.vercel.app/widget/v1.js" async></script>
```

See the [widget guide](docs/integrations/verify-widget.md). The state of the services is at [/status](https://acredia.vercel.app/status) and `/api/health`.

## Security and privacy

- **Private data stays off the blockchain.** Only the hash, the wallets and the dates are public, and they cannot be deleted.
- **Documents are private.** Only the institution, the student, and people with the student's link can open them.
- **Roles are checked on the server,** and again by row level security in the database.
- **Records of who checked a credential** are deleted after 90 days.
- **Every change is scanned** for leaked secrets, vulnerable packages and common code errors.

Found a vulnerability? Please report it privately, as described in [SECURITY.md](SECURITY.md).

## Testing

| Suite | Tests | Command |
|---|---:|---|
| App logic and API | 1,370 | `npm test` |
| Database access rules | 179 | `npm run test:rls` |
| Real browser, with accessibility checks | 125 | `npm run test:browser` |
| Smart contract | 124 | `cargo test` in `contracts/` |

Counted on 31 December 2026. The first three run in `frontend/`. [The test strategy](frontend/tests/TEST_STRATEGY.md) explains what each suite covers, and what it does not.

## Roadmap

1. **Staff wallets:** each member of staff signs with their own wallet. [Built and tested](docs/decisions/0015-staff-wallets.md); it goes live with the next contract deployment.
2. **Signed credentials:** an Open Badges 3.0 proof.
3. **Independent audit, then mainnet.** The steps are in [mainnet-readiness.md](docs/mainnet-readiness.md).

### What is not finished

- There has been **no independent audit** of the contract or the app.
- A single key owns the testnet contract. Mainnet needs [several signers](docs/owner-key-custody.md).
- The live app does not have its own email domain yet, so the number of invitation emails is limited.
- Credential emails need a mail provider to be set up; until then they wait and are dropped after 7 days.
- A downloaded credential has no signature of its own. Check it on Acredia.

## Repository

```text
contracts/            The Soroban contract, its tests and deploy scripts
frontend/
  src/app/            Pages and API routes
  src/components/     Screens and shared UI
  src/lib/            Credential hashing, wallets, Stellar, access checks
  supabase/           Database migrations and local setup
  scripts/            Backups and build checks
  tests/              Unit, database and browser tests
docs/                 Architecture, decisions, operations, legal, deployments
```

## Documentation

| Topic | Read |
|---|---|
| **Product** | [Vision](docs/product/vision.md) |
| **How it is built** | [Architecture](docs/architecture.md) · [Sign-in and roles](docs/auth-flow.md) · [Credential format and hash](docs/verifiable-credentials.md) · [Decisions](docs/decisions) |
| **Contract** | [Guide](contracts/README.md) · [Internal security review](contracts/SECURITY_AUDIT.md) · [Audit scope](contracts/THIRD_PARTY_AUDIT.md) · [Deployments](docs/deployments) |
| **Running it** | [Monitoring](docs/ops/runbook.md) · [Incidents](docs/ops/incident-response.md) · [Email](docs/ops/email-configuration.md) · [Storage renewal](docs/ops/ttl-keeper-runbook.md) · [Handing over an institution](docs/ops/poc-handover.md) · [Support](docs/support-procedures.md) |
| **Going to mainnet** | [Readiness](docs/mainnet-readiness.md) · [Contract checklist](contracts/MAINNET_CHECKLIST.md) · [Owner key](docs/owner-key-custody.md) |
| **Data and privacy** | [What is stored, and where](docs/legal/data-model.md) |
| **Integrations** | [Verify widget](docs/integrations/verify-widget.md) |

## Contributing

Bug reports and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).

Questions: [acredia.stellar@gmail.com](mailto:acredia.stellar@gmail.com). News: [@acrediastellar on X](https://x.com/acrediastellar).

## License

© 2026 Soumen Das. All rights reserved. You may read and test this code, but you need written permission to use it in a product or service: see [LICENSE](LICENSE). Code up to commit `4f84853` (31 December 2026) stays available under the [MIT License](LICENSE-MIT).
