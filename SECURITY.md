# Security

## Report a vulnerability

Please report security problems **privately**, not in a public issue.

Email **[acredia.stellar@gmail.com](mailto:acredia.stellar@gmail.com)** with the subject "Security report" and include:

- what an attacker could do, and who is affected;
- the steps to reproduce it, or a small proof of concept;
- the page, API route or contract function, and the date you tested.

Please test only with your own accounts and with testnet credentials you issued yourself. Do not open other people's data, do not send large amounts of traffic, and do not use social engineering. We will tell you what we find and credit you if you want.

Never send us a secret key, a recovery phrase or a password. We will never ask for one.

**Supported version:** the `main` branch and the live testnet app at https://acredia.vercel.app. Acredia is not on mainnet yet, and the contract has **not** had an independent audit: see [mainnet readiness](docs/mainnet-readiness.md).

## How Acredia protects credentials

| Area | What is in place |
|---|---|
| **Proof** | The contract decides whether a credential is valid. A share page hashes the stored credential again and compares it with the chain, so a changed database row does not verify. |
| **Personal data** | Only a hash goes on-chain. Documents are in private storage and open through links that expire after 5 minutes. A token ID alone shows no personal data. |
| **Access** | Sessions are verified on the server for every request. Row level security applies to every table, and a browser session can only read the database, never write to it. Accounts are by invitation only. Administrators and institution staff need a code from an authenticator app as well as their password, and new passwords need at least 15 characters. |
| **Browser** | A strict content security policy with a new nonce per request, and same-origin checks on every signed-in API route. |
| **Abuse** | Rate limits shared by all servers, with extra limits per account for actions that send email. |
| **Contract** | Two-step ownership transfer, upgrades announced on-chain about 7 days ahead, an emergency pause, and an internal [security review](contracts/SECURITY_AUDIT.md). |
| **Supply chain** | GitHub Actions pinned to exact commits, secret scanning, CodeQL, dependency review, `npm audit`, `cargo audit` and `cargo deny` on every change. |

Known gaps are listed openly in [mainnet readiness](docs/mainnet-readiness.md), for example that the contract has not had an independent audit yet.

## Secrets

- `NEXT_PUBLIC_*` values are built into the browser bundle. Never put a secret in one.
- Keep server secrets in the hosting provider's settings, and local ones in `frontend/.env.local`, which git ignores.
- Use different secrets and a different database for testnet and mainnet.
- CI scans every change with Gitleaks. A local hook does the same before a commit: see [CONTRIBUTING.md](CONTRIBUTING.md#secret-scanning).

### If a secret leaks

Changing the secret comes first. Removing it from git does not make it safe again.

| Secret | How to replace it |
|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase dashboard → Project Settings → API keys: create a new key, update the hosting settings, deploy, then disable the old one |
| `UPSTASH_REDIS_REST_TOKEN` | Upstash console → the database → reset the token |
| `CRON_SECRET`, `VERIFICATION_LOG_HASH_SECRET` | Generate a new one with `openssl rand -base64 32`. A new log secret means that older log entries can no longer be matched with newer ones |
| `RESEND_API_KEY` | Resend dashboard → API keys: create a new one, delete the old one |
| `TTL_KEEPER_ACCOUNT_SECRET` | Create and fund a new account, set both keeper variables, then empty the old account |
| Contract owner or guardian key | Follow the [incident plan](docs/ops/incident-response.md#71-owner-key-compromised--sev1-one-multisig-key-sev2) |

After any change in the hosting settings, **deploy again**. Then check the provider's logs for use that was not yours, and write down what happened.

## Verification logs

`/api/verify/[token]` records each check it answers: the result type, the time and keyed hashes of the token ID and the address of the caller. It does **not** store IP addresses, token IDs, browser details, or the verifier's email or organization in readable form.

The hashes use `VERIFICATION_LOG_HASH_SECRET`; without it, the service role key is used instead, so set a separate one in production. A nightly job deletes entries after 90 days ([runbook](docs/ops/runbook.md#data-retention)). Only admins can read them.

## Dependencies

Checked on **30 December 2026** with `npm audit --omit=dev`: **no critical** advisories, and 18 others (10 high, 5 moderate, 3 low). All 18 come from one package, `@creit.tech/stellar-wallets-kit`, which fixes the exact versions of its own dependencies. The only fix npm offers is a downgrade that would remove most wallets.

| Comes in through | Advisory | Why we accept it for now |
|---|---|---|
| `@reown/appkit*`, `@coinbase/cdp-sdk` → their own `zod` 3 | Memory use on very large input (high, GHSA-mrhx-c7xc-m3w5) | There is no fixed version 3, and forcing version 4 could break connecting a wallet |
| `@hot-wallet/sdk` → `@solana/web3.js` → `jayson` → `stream-json`, `uuid` | Slow parsing of crafted input, missing bounds check (moderate) | No compatible fix |
| `@hot-wallet/sdk` → `@near-js/crypto` → `secp256k1` → `elliptic` | Weak signing primitive (low, GHSA-848j-6mx2-7j84) | No compatible fix, and Acredia does not offer the HOT wallet |

These packages run only in the browser, while someone connects a wallet. No server code imports them, and a lint rule keeps it that way. We check again with every release of the wallet kit.

CI fails on a critical advisory (`npm audit --omit=dev --audit-level=critical`). `overrides` in `frontend/package.json` raise `axios`, `es-toolkit`, `postcss`, `semver` and `toml` to fixed versions; remove one when the packages above it ask for the fixed version themselves. The contract's own dependency exceptions are explained in [`contracts/SECURITY_AUDIT.md`](contracts/SECURITY_AUDIT.md).
