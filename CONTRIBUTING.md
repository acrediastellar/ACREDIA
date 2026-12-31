# Contributing to Acredia

Thank you for your interest in contributing to Acredia. Contributions are welcome, but please keep them focused, useful, and aligned with the project goals.

## Before You Start

Before opening a pull request, please:

- Check existing issues and pull requests to avoid duplicates.
- Open or comment on an issue first for major changes.
- Make sure the change solves a real problem in the project.
- Do not create unnecessary pull requests for very small, unrelated, or cosmetic-only changes.

Good contributions include:

- Security fixes
- Smart contract correctness fixes
- Verification flow improvements
- Authentication and authorization fixes
- Database/RLS improvements
- Bug fixes with clear reproduction steps
- Test coverage for important flows
- Documentation that helps users run or understand the project

Please avoid:

- Unnecessary formatting-only pull requests
- Random dependency changes without reason
- Large refactors without discussion
- Low-value typo-only PRs unless they fix important documentation
- Adding unrelated features without an issue

## Set up a clean clone

You need Node.js 22 or newer, npm, and Docker for the local database. The [README](README.md#run-it-on-your-computer) explains each step, including the first admin account.

```bash
git clone https://github.com/acrediastellar/ACREDIA.git
cd ACREDIA/frontend
npm ci
npx supabase start               # local database, with every migration applied
cp .env.local.example .env.local # then fill in the keys it printed
npm run dev
```

On Windows, use WSL or Git Bash. Every variable is explained in [`frontend/.env.local.example`](frontend/.env.local.example).

For contract work you also need Rust and the [Stellar CLI](https://developers.stellar.org/docs/tools/cli/install-cli):

```bash
rustup target add wasm32v1-none
cd contracts
./scripts/build-wasm.sh          # builds and optimizes; the tests load this file
cargo test --lib
```

**Changing the database:** add a migration with `npx supabase migration new <name>`, never edit one that has been applied, then run `npm run db:schema` to update the generated `frontend/supabase/schema.sql`.

## Production Safety

- Keep `SUPABASE_SERVICE_ROLE_KEY`, `VERIFICATION_LOG_HASH_SECRET`, and Stellar secret keys server-only.
- Do not put secrets in `NEXT_PUBLIC_*` variables.
- Do not paste real secrets into screenshots, logs, browser code, pull requests, or issues.
- Verify contract IDs on Stellar Expert before using them in production.
- Use Stellar Public Network only after contract review, RLS review, and deployment verification.

## Secret scanning

CI scans every change with Gitleaks. Set up the same check before each commit, once:

```bash
pip install pre-commit
pre-commit install
pre-commit run --all-files
```

If a secret gets out, replace it at once: see [SECURITY.md](SECURITY.md#if-a-secret-leaks).

## Reporting Issues

Report security problems privately: see [SECURITY.md](SECURITY.md). For everything else, use the GitHub issue templates. Reports should include:

- Required labels or area selection, such as `bug`, `setup`, `docs`, `frontend`, `contracts`, `database`, or `ci`.
- Exact affected file paths, for example `frontend/src/lib/contracts.ts` or `contracts/src/lib.rs`.
- Clean-clone setup commands copied from the README or this file.
- Environment details: OS, Node version, npm version, browser, wallet, and Stellar network.
- Expected behavior, actual behavior, and the smallest reproduction steps.

Issues missing setup steps, labels/area, or file paths may be closed until enough detail is provided.

## Engineering Standards

These are the parts of the codebase that are already done right. Every pull request is reviewed against them, and a PR that weakens one of them will be asked to change, even if its tests pass.

- **Verification trusts the chain, not the database.** Status checks (`frontend/src/app/api/verify/[token]/route.ts`) read existence, revocation, expiry and issuer authorization from the contract only (`frontend/src/lib/contractReads.ts` never touches the database). The share page (`frontend/src/lib/sharedCredential.ts`) re-hashes the stored credential against the on-chain `credential_hash` and displays only fields that hash covers. Do not add a code path where editing a database row can make a credential verify, un-revoke it, or change what it shows.
- **A token ID shows status only.** Who holds a credential and what it certifies are visible only through the holder's share link. Do not add holder data to `/api/verify` or to any page addressed by token ID.
- **Runtime config fails fast.** `frontend/src/lib/runtimeConfig.ts` refuses known testnet contract IDs on mainnet, requires an explicit network in production, and blocks secrets from `NEXT_PUBLIC_*`. New environment variables go through `runtimeConfig`, not raw `process.env` reads, and must keep these guarantees.
- **No hardcoded network values.** Explorer URLs, Horizon/RPC endpoints and passphrases come from `runtimeConfig.stellar` (for example `explorerBaseUrl`). Never write `testnet` or `public` into a URL in a component.
- **Contract governance stays intact.** Two-step ownership (`transfer_owner` → `accept_owner`), the timelocked upgrade (`propose_upgrade` → `upgrade`), `pause`, typed `ContractError` returns, the bounded `MAX_BATCH_SIZE`, and TTL management are deliberate. Changes to any of them need an issue, an explanation, and tests. Behaviour changes to `contracts/src/lib.rs` must add or update unit tests, and property tests where an invariant is involved.
- **Every API route is rate limited** with `enforceRateLimit` (`frontend/src/lib/rateLimit.ts`). Routes that send email or other costly side effects also get a per-user quota, not only a per-IP limit.
- **New and changed API routes validate their input** with a zod schema and return the `{ success, error }` envelope used across `frontend/src/app/api/`. Some older routes do not validate yet; if your PR touches one, add the schema.
- **The CSP stays strict.** Scripts are allowed by per-request nonce and `strict-dynamic`. Do not add `'unsafe-inline'` or `'unsafe-eval'` to `script-src` in production. New external origins go in `frontend/src/lib/securityHeaders.ts` only when the feature actually uses them, with the reason in the PR. Every page renders per request so it can carry the nonce ([ADR 0007](docs/decisions/0007-csp-nonce-on-every-page.md)): do not make a page static (`export const dynamic = 'force-static'`, `revalidate`, `generateStaticParams`). A static page works in `npm run dev` but its scripts are blocked in production; CI checks the build for this (`frontend/scripts/check-dynamic-pages.mjs`).
- **Pages stay within their JavaScript budget.** After `next build`, CI checks every page's initial client JS, gzipped, against its group's budget (public pages 115 KB, share page 155 KB, sign-in 180 KB, consoles 360 KB: `frontend/scripts/check-bundle-budget.mjs`), and runs Lighthouse on `/`, `/verify`, `/auth/login` and a share page (`frontend/lighthouserc.json`: mobile performance ≥ 85, accessibility ≥ 95, CLS ≤ 0.1, blocking time ≤ 300 ms). Load heavy code on demand with `next/dynamic` or `import()`. Run both locally with `npm run build && npm run check:bundle-budget && npm run lighthouse`. If a page has to grow, raise its budget in the same PR and say why.
- **Wallet libraries stay behind the wallet boundary.** Only `frontend/src/lib/wallet/` may import a wallet library. Everything else uses the `WalletAdapter` from `@/lib/wallet`. ESLint enforces this; do not disable the rule.
- **Use design tokens, not raw colours.** Use the semantic utilities defined in `frontend/src/app/globals.css` (`bg-primary`, `text-success`, `border-warning`, …). Do not add Tailwind palette classes such as `bg-gray-50` or `text-amber-800`.
- **Console pages need no auth wrapper.** The session is a cookie read on the server ([ADR 0008](docs/decisions/0008-cookie-sessions.md)). Pages under `frontend/src/app/(console)/` get their skeleton and sign-in redirect from the segment layout; do not add `ProtectedRoute` or a role check of your own, and never treat browser-side role state as access control.
- **Mutating API routes go through `serverAuth`.** Every route that reads or changes user data starts with a guard from `frontend/src/lib/serverAuth.ts`, `memberRouteAuth.ts` or `studentRouteAuth.ts` ([list](docs/auth-flow.md#4-api-route-guards)), which enforce the same-origin rule and verify the cookie session with Supabase Auth. Do not read the cookie or a bearer header yourself; Public routes and the `CRON_SECRET` routes are the only exceptions.
- **Browser data calls use the API client.** Call routes with `api.*` from `frontend/src/lib/client/apiClient.ts`, which sends the cookie, no auth header, and retries once after refreshing a `401`. Do not hand-roll `fetch` with an `Authorization` header.
- **Record decisions and procedures.** A change to architecture, data retention, roles, or key custody gets an ADR in `docs/decisions/`. A change to how the system is operated updates the matching runbook in `docs/ops/`.
- **CI stays pinned and green.** GitHub Actions are pinned to full commit SHAs. Gitleaks, CodeQL, dependency review, `cargo audit` and `cargo deny` must pass; do not skip or weaken them.

## License of contributions

Acredia is source-available, not open source: see [LICENSE](LICENSE). You keep the copyright in what you contribute. By opening a pull request, you confirm that you wrote the work or have the right to submit it, and you give Soumen Das a permanent, worldwide, free license to use, change, sublicense and distribute it as part of Acredia, under any terms.

## Pull Requests

Before opening a pull request:

- Keep the change scoped to the issue or documented problem.
- Add or update tests when changing behavior.
- Update the README, the example env file and the docs when behavior or setup changes.
- **Responsive Design Checklist**:
  - Test UI changes at 320px, 375px, 768px, 1024px, and 1440px.
  - Ensure no horizontal scrolling occurs on mobile devices (e.g., test using browser dev tools).
  - Verify tap targets are at least 44x44px on mobile devices.
  - Ensure flex/grid layouts collapse properly on smaller screens.
  - Wrap data tables and long credential lists in `overflow-x-auto`.
- Run the relevant checks locally where possible:

```bash
cd frontend
npm run lint
npx tsc --noEmit
npm test
npm run build
npm run test:browser     # first time: npx playwright install chromium
npm run test:rls         # needs Docker
```

```bash
cd contracts
cargo fmt -- --check
./scripts/build-wasm.sh
cargo test --lib
cargo clippy --target wasm32v1-none
```
