# AcrediaCredential smart contract

The Soroban contract, written in Rust, that decides who may issue an Acredia credential and whether a credential is valid.

> **On testnet:** [`CCHPRXMXPLESINFFWNEE2NJLCS5CZXDCBQ46AURMCKWTN4CJOXN6JKGO`](https://stellar.expert/explorer/testnet/contract/CCHPRXMXPLESINFFWNEE2NJLCS5CZXDCBQ46AURMCKWTN4CJOXN6JKGO), deployed 30 December 2026 ([record](../docs/deployments/2026-12-30-testnet.md)). It is **not** on mainnet, and it has had no independent audit yet.

## Overview

**Before deploying to mainnet**, read [MAINNET_CHECKLIST.md](./MAINNET_CHECKLIST.md) (owner-key custody, upgrade governance, TTL/keeper strategy, event coverage, error taxonomy, third-party audit) and [SECURITY_AUDIT.md](./SECURITY_AUDIT.md) (internal security review findings and their resolution status).

One contract in one file, [`src/lib.rs`](src/lib.rs). It stores a hash of each credential, never the credential itself.

### Functions

- `__constructor(owner)` - Runs once, atomically, at deploy time and sets the owner (there is no `initialize`)
- `get_owner()` - Read the current contract owner
- `get_pending_owner()` - Read the pending owner awaiting acceptance
- `transfer_owner(new_owner)` - Propose a two-step ownership transfer
- `accept_owner()` - Accept a pending ownership transfer
- `authorize_issuer(issuer)` - Authorize an institution to issue
- `revoke_issuer(issuer)` - Revoke institution authorization
- `set_guardian(guardian)`, `get_guardian()` - Set, remove (`None`) or read the emergency key (setting is Owner only)
- `pause()`, `unpause()`, `is_paused()` - Stop and resume issuing and revoking (changing it is Owner only)
- `guardian_pause()` - Pause with the emergency key; it can do nothing else
- `cancel_owner_transfer()` - Withdraw an ownership transfer not yet accepted (Owner only)
- `is_authorized_issuer(issuer)` - Check authorization status
- `set_issuer_profile(issuer, name, profile_uri)`, `get_issuer_profile(issuer)` - An institution's public name and link on-chain (setting is for the issuer itself, while authorized)
- `issue_credential(student, issuer, hash, expires_at)` - Issue a credential; only the hash is stored on-chain, `student` is the holder's wallet and optional, `expires_at` is an optional Unix timestamp fixed at issuance
- `batch_issue_credential(issuer, ...)` - Issue up to 20 credentials in one transaction; each row succeeds or fails on its own
- `revoke_credential(token_id, issuer)` - Revoke issued credential (by its issuer, while authorized)
- `add_operator(issuer, operator)`, `remove_operator(issuer, operator)`, `get_operators(issuer)` - An institution's staff wallets, up to 20 (changing them is for the issuer's own wallet)
- `operator_issue(operator, student, issuer, hash, expires_at)`, `operator_batch_issue(operator, issuer, ...)` - Issue in the institution's name, signed by a staff wallet
- `operator_revoke(operator, token_id, issuer)` - Revoke a credential that this staff wallet issued
- `admin_revoke_credential(token_id)` - Owner override to revoke any credential for compromised-issuer incident response (Owner only)
- `get_credential(token_id)` - Get credential by ID
- `verify_credential(hash)` - Verify credential by hash
- `is_revoked(token_id)` - Check revocation status
- `credential_status(token_id)` - `Valid`, `Revoked`, `Expired` or `NotFound` in one call (`Revoked` wins over `Expired`)
- `total_credentials()` - Get total credentials issued
- `bump_credential(token_id)` - Extend TTL of a credential (permissionless)
- `propose_upgrade(new_wasm_hash)` - Propose a WASM upgrade, starting the timelock (Owner only)
- `upgrade(new_wasm_hash)` - Execute a proposed upgrade after the timelock elapses (Owner only)
- `cancel_upgrade()` - Abandon a pending upgrade proposal (Owner only)
- `get_pending_upgrade()` - Read the pending upgrade proposal, if any
- `get_storage_version()` - Read the current storage schema version
- `migrate()` - Run schema and data migrations (Owner only)

## Prerequisites

Before building and deploying, ensure you have:

1. **Rust**, current stable, with the WASM target
   ```bash
   curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
   rustup target add wasm32v1-none
   ```
   and **Node.js**, which the build script uses to run the WASM optimizer.

2. **Stellar CLI**
   ```bash
   cargo install --locked stellar-cli
   ```

3. **Stellar Account**
   ```bash
   stellar keys generate admin --network testnet
   stellar keys fund admin --network testnet
   ```

## Project Structure

```
contracts/
├── src/lib.rs             # The contract and its tests
├── scripts/build-wasm.sh  # Builds and optimizes the WASM: always deploy its output
├── Cargo.toml, Cargo.lock # soroban-sdk 26.0.1, exact versions
├── Makefile               # Shortcuts for build, test and deploy
├── deny.toml, .cargo/     # Rules for cargo deny and cargo audit
├── SECURITY_AUDIT.md      # Internal security review
├── THIRD_PARTY_AUDIT.md   # Scope for the independent audit
└── MAINNET_CHECKLIST.md   # What must be true before mainnet
```

## Development

### Build Contract

```bash
cd contracts
./scripts/build-wasm.sh
```

**Output**: `target/wasm32v1-none/release/acredia_stellar.wasm`

### Run Tests

```bash
./scripts/build-wasm.sh   # the upgrade tests load this file
cargo test --lib
```

### Format and Lint

```bash
cargo fmt
cargo clippy
cargo check
```

## Deployment Guide

### Step 1: Set Up Testnet

```bash
# Create Stellar identity
stellar keys generate admin --network testnet

# Fund account with testnet XLM
stellar keys fund admin --network testnet

# Verify account
stellar keys address admin
```

### Step 2: Build Contract

```bash
./scripts/build-wasm.sh
```

### Step 3: Deploy to Stellar Testnet (sets the owner)

The owner is set by the contract's `__constructor`, which runs **atomically in
the deploy transaction**, so nobody can claim ownership between deploy and
setup ([SECURITY_AUDIT.md](./SECURITY_AUDIT.md) F-1). Constructor arguments go
after `--`:

```bash
OWNER_ADDR=<the owner account, e.g. the multisig account G...>

stellar contract deploy \
  --wasm target/wasm32v1-none/release/acredia_stellar.wasm \
  --source admin \
  --network testnet \
  -- \
  --owner $OWNER_ADDR
```

**Save the contract ID** from output (format: `CXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX`)

### Step 4: Verify the Owner Immediately

The constructor deliberately does not require the owner's signature (the owner
is a multisig account, and requiring it would mean collecting multisig
signatures on the deploy itself). So check the owner **before doing anything
else**:

```bash
stellar contract invoke --id <CONTRACT_ID> --source admin --network testnet -- get_owner
```

It must print exactly `$OWNER_ADDR`. If it does not, discard this contract and
deploy again: nothing has been issued yet, so a fresh deploy costs nothing.

### Step 4b: Transfer Ownership Safely (Optional)

Ownership transfers use a two-step flow:

1. Current owner proposes a new owner:

```bash
stellar contract invoke \
  --id <CONTRACT_ID> \
  --source admin \
  --network testnet \
  -- \
  transfer_owner \
  --new_owner <NEW_OWNER_ADDRESS>
```

2. Pending owner accepts ownership:

```bash
stellar contract invoke \
  --id <CONTRACT_ID> \
  --source <NEW_OWNER_IDENTITY> \
  --network testnet \
  -- \
  accept_owner
```

### Step 5: Configure Frontend

Set these in `frontend/.env.local`, or in the hosting settings, then build again:

```env
NEXT_PUBLIC_STELLAR_NETWORK=testnet
NEXT_PUBLIC_CREDENTIAL_NFT_CONTRACT=<CONTRACT_ID>
NEXT_PUBLIC_CREDENTIAL_REGISTRY_CONTRACT=<CONTRACT_ID>
NEXT_PUBLIC_CREDENTIAL_NFT_CONTRACT_ID=<CONTRACT_ID>
```

All three hold the same contract ID; the last one is read by the indexer.
**Token IDs start again at 1 in a new contract, and the database accepts each
token ID once:** use a database without credentials.

## Production Deployment (Mainnet)

> Not done yet. Every item in [MAINNET_CHECKLIST.md](./MAINNET_CHECKLIST.md) comes first.

```bash
# Build with optimizations (same command)
./scripts/build-wasm.sh

# Deploy to Stellar Mainnet. The owner MUST be the multisig account
# (docs/owner-key-custody.md); verify it with get_owner right after (Step 4).
stellar contract deploy \
  --wasm target/wasm32v1-none/release/acredia_stellar.wasm \
  --source admin \
  --network mainnet \
  -- \
  --owner <MULTISIG_OWNER_ADDRESS>
```

Then follow the cutover steps in [mainnet-readiness.md](../docs/mainnet-readiness.md#5-the-cutover-procedure).
The web app needs `NEXT_PUBLIC_STELLAR_NETWORK=mainnet`, the new contract ID and Redis.

## Contract Operations

### Authorize an Issuer (Institution)

```bash
stellar contract invoke \
  --id <CONTRACT_ID> \
  --source admin \
  --network testnet \
  -- \
  authorize_issuer \
  --issuer <INSTITUTION_ADDRESS>
```

### Revoke an Issuer (Institution)

```bash
stellar contract invoke \
  --id <CONTRACT_ID> \
  --source admin \
  --network testnet \
  -- \
  revoke_issuer \
  --issuer <INSTITUTION_ADDRESS>
```

Important semantics:
- `authorize_issuer` and `revoke_issuer` are idempotent: repeating one succeeds
  and emits no second event.
- `revoke_issuer` stops that institution issuing and revoking until it is authorized again.
- Previously issued credentials remain stored immutably and remain verifiable.
- Revoking an issuer does not retroactively invalidate or alter older credentials.
- The verify UI surfaces the issuer authorization state explicitly so verifiers can see whether the issuer is currently authorized.

### Issue a Credential

```bash
stellar contract invoke \
  --id <CONTRACT_ID> \
  --source <INSTITUTION_ADDRESS> \
  --network testnet \
  -- \
  issue_credential \
  --student '"<STUDENT_ADDRESS>"' \
  --issuer <INSTITUTION_ADDRESS> \
  --credential_hash "<64_CHAR_SHA256_HEX_DIGEST>"
```

Leave out `--student` for a student without a wallet. Add `--expires_at <UNIX_SECONDS>` for a credential that expires; it must be in
the future, and it cannot be changed after issuance. Only the hash is stored
on-chain; the credential's content stays off-chain (no IPFS URI).

### Verify Credential

```bash
stellar contract invoke \
  --id <CONTRACT_ID> \
  --source admin \
  --network testnet \
  -- \
  verify_credential \
  --credential_hash "<64_CHAR_SHA256_HEX_DIGEST>"
```

### Check Revocation Status

```bash
stellar contract invoke \
  --id <CONTRACT_ID> \
  --source admin \
  --network testnet \
  -- \
  is_revoked \
  --token_id 1
```

### Revoke a Credential

```bash
stellar contract invoke \
  --id <CONTRACT_ID> \
  --source <INSTITUTION_ADDRESS> \
  --network testnet \
  -- \
  revoke_credential \
  --token_id 1 \
  --issuer <INSTITUTION_ADDRESS>
```

### Staff Wallets

An institution can let its staff sign with their own wallets instead of sharing one key
([ADR 0015](../docs/decisions/0015-staff-wallets.md)). The institution's own wallet adds them:

```bash
stellar contract invoke \
  --id <CONTRACT_ID> \
  --source <INSTITUTION_ADDRESS> \
  --network testnet \
  -- \
  add_operator \
  --issuer <INSTITUTION_ADDRESS> \
  --operator <STAFF_ADDRESS>
```

The staff member then signs `operator_issue`, `operator_batch_issue` or `operator_revoke`
with `--operator <STAFF_ADDRESS> --issuer <INSTITUTION_ADDRESS>`. The credential records the
institution as `issuer` and the staff wallet as `issued_by`.

- `remove_operator` takes effect at once, also while the contract is paused. Credentials the
  wallet issued stay valid.
- A staff wallet can revoke only what it issued. The institution's own wallet can revoke all of it.
- `revoke_issuer` removes the institution's staff wallets as well.

The contract now on testnet was deployed before this and does not have these functions.

### Platform (Owner) Revocation Override

By default only the institution that issued a credential, or the staff wallet that signed it, can revoke it. `admin_revoke_credential`
adds a narrow owner-gated override for one scenario the issuer-only path cannot handle: an issuer's
signing key is compromised or lost, so a specific bad credential can no longer be revoked by the
address that issued it.

```bash
stellar contract invoke \
  --id <CONTRACT_ID> \
  --source admin \
  --network testnet \
  -- \
  admin_revoke_credential \
  --token_id 1
```

**Public guarantee — the platform revokes only in the open.** A platform-initiated revocation emits
a **distinct** `credential_revoked_by_owner` event (never the issuer path's `credential_revoked`). The off-chain indexer
records which path revoked each credential (`revocation_source`: `issuer` vs `platform`), and the
public verification API and verify page surface that distinction to every verifier. The owner can
revoke a credential over an institution's head, but can never do so silently or while masquerading
as the institution's own revocation. See
[docs/decisions/0004-owner-credential-revocation-override.md](../docs/decisions/0004-owner-credential-revocation-override.md)
and [SECURITY_AUDIT.md](./SECURITY_AUDIT.md) F-5.

## Contract Verification

View deployed contracts on Stellar Expert:

- **Testnet**: https://stellar.expert/explorer/testnet/contract/<CONTRACT_ID>
- **Mainnet**: https://stellar.expert/explorer/public/contract/<CONTRACT_ID>

## Troubleshooting

### Build Errors
- **Solution**: Update Rust: `rustup update`
- **Solution**: Install the Stellar CLI: `cargo install --locked stellar-cli`

### Deployment Fails
- **Check**: Account has XLM for fees: the `admin` account on Stellar Expert (`stellar keys address admin` prints it)
- **Check**: Network connectivity: `curl https://horizon-testnet.stellar.org`

### Contract Invocation Issues
- **Debug**: Add `--trace` flag to see detailed logs
- **Check**: Contract ID is correct format (starts with C)
- **Check**: Source account has XLM for fees

## Documentation & Resources

- **[Soroban Documentation](https://developers.stellar.org/docs/learn/stellar-core/soroban-introduction)**
- **[Soroban SDK Repository](https://github.com/stellar/rs-soroban-sdk)**
- **[Stellar CLI Guide](https://developers.stellar.org/docs/build/guides/cli)**
- **[Soroban Examples](https://github.com/stellar/rs-soroban-sdk/tree/master/examples)**
- **[Stellar Laboratory](https://laboratory.stellar.org/)**

## Contract Upgrades & Governance

This contract features an owner-gated upgradeability and data migration path to allow resolving bugs or updating contract logic without redeploying a new contract address (which would break existing QR codes/verification links).

### Who Can Upgrade?
Only the contract `Owner` can propose, cancel, or execute an upgrade. Every step calls `owner.require_auth()` to prevent unauthorized code updates.

### Upgrade Policy (on-chain timelock)

Upgrades are **timelocked and announced on-chain**. An upgrade cannot take effect the moment the owner decides to run it; it must first be proposed, and then it can only be executed after a fixed delay has elapsed. This gives credential holders and third-party verifiers a public, fixed window to inspect exactly which code is about to run before it can replace the live contract.

- **Two-step flow**: `propose_upgrade(new_wasm_hash)` records the target WASM hash and emits an `upgrade_proposed` event; `upgrade(new_wasm_hash)` executes it. `upgrade` succeeds only when a matching proposal exists, the supplied hash equals the proposed hash, and the timelock has elapsed — otherwise it fails with `UpgradeNotProposed`, `UpgradeHashMismatch`, or `UpgradeTimelockActive` and changes nothing.
- **Timelock window**: `UPGRADE_TIMELOCK_LEDGERS = 120_960` ledgers (~7 days at 5 s/ledger) between proposal and earliest execution.
- **Hash commitment**: the proposal commits to a specific WASM hash. The executing call must present the same hash, so the code that ships is exactly the code that was announced — a proposal cannot be swapped for different code at execution time.
- **Announcement & transparency**: the pending proposal (target hash + earliest-execution ledger) is emitted as `upgrade_proposed` and is readable on-chain at any time via `get_pending_upgrade`.
- **Cancellation**: `cancel_upgrade` (owner-gated, emits `upgrade_cancelled`) abandons a pending proposal, e.g. if a mistake or a better fix is found before the window elapses.
- **Recommendations for Production**: on top of this timelock, it is recommended that the `Owner` address is a multi-signature account (e.g. Stellar's native multi-sig or a smart-contract multisig wallet) so that proposing and executing an upgrade also requires a threshold of signers.

Rationale and the choice of window are recorded in [docs/decisions/0005-upgrade-timelock.md](../docs/decisions/0005-upgrade-timelock.md).

### Upgrade Procedure
To update an **existing** contract ID, first confirm the currently deployed
interface and owner. Local source files do not change code already on the
ledger. A newly deployed instance gets its owner from the constructor at deploy
time; an in-place upgrade
keeps the existing address and storage. Use a disposable testnet contract for
the first full rehearsal.

The commands below apply **only after the currently deployed contract already
exposes** `propose_upgrade` and `get_pending_upgrade`. Inspect it first:

```bash
stellar contract info interface --network testnet --contract-id <CONTRACT_ID>
```

**Do not upgrade a contract deployed before staff wallets (2026-12-31) to this code.**
`Credential` gained the field `issued_by`, so credentials stored earlier could no longer be
read, and `migrate` does not convert them. Deploy a new contract instead.

If those functions are absent, the deployed contract is an older version. Its
old `upgrade` entrypoint controls the transition to this timelocked version;
the new timelock cannot govern code that has not been installed yet. Review
that on-chain interface, storage compatibility and owner authorization before
any upgrade, and record the one-time bootstrap transition. A fresh isolated
testnet deployment is the safer route for testing this checkout.

1. **Build and upload the new WASM without creating another contract instance**:
   ```bash
   cd contracts
   ./scripts/build-wasm.sh
   stellar contract upload \
     --wasm target/wasm32v1-none/release/acredia_stellar.wasm \
     --source admin \
     --network testnet
   ```
   Record the returned WASM hash. `stellar contract deploy --wasm ...`
   creates a **new contract ID**; it is not an in-place upgrade.

2. **Propose the Upgrade** (starts the timelock and publishes the announcement):
   ```bash
   stellar contract invoke \
     --id <CONTRACT_ID> \
     --source admin \
     --network testnet \
     -- \
     propose_upgrade \
     --new_wasm_hash "<NEW_WASM_HASH>"
   ```
   Anyone can read the pending proposal (target hash and earliest-execution ledger) with `get_pending_upgrade`.

3. **Wait for the timelock** (~7 days / 120,960 ledgers) to elapse.

4. **Execute the Upgrade** (only succeeds after the window, and only for the proposed hash):
   ```bash
   stellar contract invoke \
     --id <CONTRACT_ID> \
     --source admin \
     --network testnet \
     -- \
     upgrade \
     --new_wasm_hash "<NEW_WASM_HASH>"
   ```
   To abandon a proposal before executing it, call `cancel_upgrade`.

5. **Schema / State Migration** (If applicable):
   If the new WASM version introduces changes to the storage structures, run the migration function:
   ```bash
   stellar contract invoke \
     --id <CONTRACT_ID> \
     --source admin \
     --network testnet \
     -- \
     migrate
   ```

## Storage Archival & TTL Strategy

Soroban persistent storage entries have a finite TTL (Time-To-Live) measured in ledgers. Entries whose TTL expires are **archived** and become inaccessible until restored. For a credential platform this is a correctness failure — `verify_credential` would silently return `None` for a legitimately issued credential.

### How this contract prevents archival

| Entry | Who keeps it alive |
|---|---|
| `Credential`, `HashIndex` | The keeper, through `bump_credential`, to the network maximum (~180 days). Any other use guarantees at least ~30 days. New entries start with ~120 days on mainnet, ~30 on testnet. |
| `Authorized`, `Operators`, `IssuerProfile`, `TotalCredentials` | Extended to the maximum each time they are used |
| Instance (`Owner`, `NextTokenId`, …) and the contract's code | The keeper, with `ExtendFootprintTTL`. The contract itself only extends them in their last ~3 days, to ~7 |

Rent for the code is by far the largest cost, which is why ordinary calls do not
pay it. The constants and the reasoning are at the top of `src/lib.rs`; measured
costs are in [deploy-cost.md](../docs/testing/deploy-cost.md).

### Public bump entry-point

Anyone (no authorization required) can call `bump_credential(token_id)` to extend the TTL of a single credential and its hash index. This allows:

- **Off-chain keepers / bots** to maintain credentials with a periodic sweep.
- **Credential holders** to keep their own credential alive.
- **Third-party verifiers** to ensure a credential they rely on stays accessible.

```bash
   stellar contract invoke \
  --id <CONTRACT_ID> \
  --network testnet \
  -- \
  bump_credential \
  --token_id 1
```

### Archival & restore model

If an entry's TTL expires before it is bumped, the network archives it. The entry is no longer readable until it is restored via `RestoreFootprintOp`. After restoration the entry can be bumped again.

Restoration is an off-chain operation performed via the Stellar CLI or Horizon API and is outside the scope of this contract. See [Stellar docs — restoring archived data](https://developers.stellar.org/docs/learn/smart-contract-internals/persisting-data) for details.

### Recommended off-chain TTL maintenance

For production deployments:
1. Run a keeper that goes through all issued token IDs and calls `bump_credential` for those close to expiry.
2. Extend the contract's instance and code with `ExtendFootprintTTL`. Ordinary calls do not do this.

   The app's daily keeper (`/api/cron/ttl-keeper`) does both jobs, for up to about 4,500 credentials ([runbook](../docs/ops/ttl-keeper-runbook.md)).
3. Set alerts when a credential's live-until ledger falls below 1,000,000 (≈ 60 days).

> **Note:** the on-chain record holds only the credential hash; there is no
> IPFS URI (review §3.11). The credential's content is stored privately
> off-chain, so the TTL keeper above is the only keeper this contract needs.

## Events

Every state-changing entrypoint publishes an event so off-chain indexers and monitoring never
have to poll contract state to detect a change. Topics are listed in publish order; `data` is the
event payload.

| First topic (+ indexed topics) | Emitted by | Data fields |
|---|---|---|
| `initialized` | constructor (deploy) | `owner` |
| `owner_transfer_proposed` (+ `owner`) | `transfer_owner` | `new_owner` |
| `owner_transfer_accepted` (+ `previous_owner`) | `accept_owner` | `new_owner` |
| `owner_transfer_cancelled` (+ `owner`) | `cancel_owner_transfer` | `new_owner` |
| `guardian_changed` | `set_guardian` | `guardian` (none when removed) |
| `issuer_authorized` (+ `issuer`) | `authorize_issuer` (only when it changes state) | none |
| `issuer_revoked` (+ `issuer`) | `revoke_issuer` (only when it changes state). The issuer's staff wallets are removed with it, without events of their own | none |
| `operator_added` (+ `issuer`, `operator`) | `add_operator` (only when it changes state) | none |
| `operator_removed` (+ `issuer`, `operator`) | `remove_operator` (only when it changes state) | none |
| `issuer_profile_updated` (+ `issuer`) | `set_issuer_profile` | `name`, `profile_uri`, `updated_at` |
| `credential_issued` (+ `token_id`) | `issue_credential`, `operator_issue`, each row of a batch | `student`, `issuer`, `issued_by`, `credential_hash`, `expires_at` |
| `batch_issued` (+ `issuer`) | `batch_issue_credential`, `operator_batch_issue` | `issued_by`, `requested`, `issued` |
| `credential_revoked` (+ `token_id`) | `revoke_credential`, `operator_revoke` | `issuer`, `revoked_by` |
| `credential_revoked_by_owner` (+ `token_id`) | `admin_revoke_credential` | `owner` |
| `paused` | `pause`, `guardian_pause` | `by` |
| `unpaused` | `unpause` | none |
| `upgrade_proposed` | `propose_upgrade` | `wasm_hash`, `ready_ledger` |
| `upgrade_cancelled` | `cancel_upgrade` | none |
| `upgraded` | `upgrade` | `wasm_hash` |
| `migrated` (+ `from_version`) | `migrate` | `to_version` |

Events are typed with `#[contractevent]`: the first topic is the event name, then the indexed
fields marked `(+ …)`; the data is a map keyed by field name, so readers decode by name and new
fields can be added without breaking them.

`bump_credential`, all read-only getters (`get_owner`, `verify_credential`, `is_revoked`,
`get_pending_upgrade`, …), and `get_pending_owner` do not emit events — they don't change state.

## Error Taxonomy

`operator_issue`, `operator_batch_issue` and `operator_revoke` return every error listed for
`issue_credential`, `batch_issue_credential` and `revoke_credential`, and `NotOperator`.

All fallible entrypoints return `Result<T, ContractError>`. Codes are never renumbered or reused;
codes **1** (`AlreadyInitialized`, there is no `initialize`) and **17** (`IpfsUriTooLarge`, there is
no URI) are retired.

| Variant | Code | Meaning | Returned by |
|---|---|---|---|
| `IssuerNotAuthorized` | 2 | Caller of `issue_credential` / `batch_issue_credential` is not a currently-authorized issuer; also `set_issuer_profile`, and `revoke_credential` by an issuer whose authorization was withdrawn | `issue_credential`, `batch_issue_credential`, `set_issuer_profile`, `revoke_credential`, `add_operator` |
| `CredentialAlreadyExists` | 3 | `credential_hash` is already indexed by another credential | `issue_credential`, per row in `batch_issue_credential` |
| `CredentialNotFound` | 4 | `token_id` does not exist (or has been archived and not yet restored) | `get_credential`, `revoke_credential`, `admin_revoke_credential`, `bump_credential` |
| `AlreadyRevoked` | 5 | Credential is already marked revoked | `revoke_credential`, `admin_revoke_credential` |
| `UnauthorizedRevoker` | 6 | The credential belongs to another issuer, or a staff wallet tried to revoke one it did not issue (checked *before* `AlreadyRevoked` — see `SECURITY_AUDIT.md`) | `revoke_credential` |
| `NotInitialized` | 7 | The owner record is missing from storage. Cannot happen in a contract deployed with this code (the constructor sets it); kept as a typed failure instead of an opaque panic | any owner-gated entrypoint |
| `SameOwner` | 8 | `transfer_owner` called with the current owner's own address | `transfer_owner` |
| `NoPendingOwner` | 9 | No transfer in progress | `accept_owner`, `cancel_owner_transfer` |
| `ContractPaused` | 10 | State-changing call attempted while the contract is paused | `issue_credential`, `batch_issue_credential`, `revoke_credential`, `add_operator` |
| `BatchTooLarge` | 11 | More than `MAX_BATCH_SIZE` rows | `batch_issue_credential` |
| `EmptyBatch` | 12 | No rows | `batch_issue_credential` |
| `ProfileTooLarge` | 13 | Issuer name or profile URI over its length cap | `set_issuer_profile` |
| `UpgradeNotProposed` | 14 | No pending upgrade | `upgrade`, `cancel_upgrade` |
| `UpgradeHashMismatch` | 15 | WASM hash differs from the proposed one | `upgrade` |
| `UpgradeTimelockActive` | 16 | Timelock has not elapsed | `upgrade` |
| `InvalidExpiry` | 18 | `expires_at` is not after the ledger time at issuance | `issue_credential`, per row in `batch_issue_credential` |
| `NoGuardian` | 19 | No guardian is set | `guardian_pause` |
| `NotOperator` | 20 | The signer is not one of this issuer's staff wallets | `operator_issue`, `operator_batch_issue`, `operator_revoke` |
| `TooManyOperators` | 21 | The issuer already has 20 staff wallets | `add_operator` |
| `InvalidOperator` | 22 | The issuer named itself as staff | `add_operator` |

Beyond `ContractError`, calls can also fail at the host level with an authorization error (no
matching `require_auth`) before ever reaching contract logic — this is not a `ContractError`
variant and is not returned as a typed `Err`; it surfaces as a transaction/simulation failure.
Every entrypoint that requires authorization has an explicit test proving this
(`test_*_requires_owner_auth` in `src/lib.rs`).

## Security Notes

⚠️ **Critical**:
- Never commit private keys or secrets
- Always use separate accounts for testnet and mainnet
- Complete every item in [MAINNET_CHECKLIST.md](./MAINNET_CHECKLIST.md) — including an
  independent third-party audit — before mainnet deployment; see
  [SECURITY_AUDIT.md](./SECURITY_AUDIT.md) for the internal review this project starts from
- Verify contract IDs on Stellar Expert before interactions
- Implement proper access control in backend systems
- Monitor for unauthorized issuers
- Run a keeper bot to extend credential TTLs (see Storage Archival section above)

## License

See [LICENSE](../LICENSE). Code up to commit `4f84853` (31 December 2026) stays available under the [MIT License](../LICENSE-MIT).

## Help

Open an [issue](https://github.com/acrediastellar/ACREDIA/issues), or see the [Stellar developer documentation](https://developers.stellar.org/) and [Discord](https://discord.gg/stellardev). Report security problems privately: [SECURITY.md](../SECURITY.md).
