#![no_std]
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, Address,
    BytesN, Env, String, Vec,
};

// ---------------------------------------------------------------------------
// TTL / archival constants
//
// Network limits, read from both networks' config settings on 2026-12-22:
//   max_entry_ttl       3_110_400 ledgers (~180 days at 5 s/ledger), both
//   min_persistent_ttl  2_073_600 (~120 days) mainnet, 120_960 (~7 days) testnet
//
// Rent is charged per byte per ledger of life, to whoever's transaction adds
// that life. Two kinds of entry are treated differently:
//
//   • Issuer authorizations, profiles and the counter are few and small, so
//     each use extends them to the network maximum. The host clamps the bump
//     to max_entry_ttl - 1, and no TTL can reach the threshold, so each call
//     tops the entry back up. `bump_credential` does the same for a credential.
//
//   • Issuing, revoking or reading a credential only guarantees it ~30 days.
//     On mainnet a new credential already gets ~120, so issuing adds no rent
//     and the keeper, which reaches every credential within 90 days, extends
//     it. Buying the maximum at issuance cost more than a transaction is
//     allowed to pay (2^32 stroops, ~429 XLM) when testnet rent spiked.
//
//   • The instance carries the contract's code with it, and code is billed at
//     its in-memory size (hundreds of KB). Extending that on every call made
//     deployment and ordinary calls pay for up to ~180 days of program storage.
//     The off-chain TTL keeper pays that rent instead. INSTANCE_* is only the
//     safety net if the keeper stops: a call made in the program's last 3 days
//     extends it to 7. The threshold is below both networks' min_persistent_ttl,
//     so a fresh deployment never triggers it.
// ---------------------------------------------------------------------------
const PERSISTENT_BUMP_AMOUNT: u32 = 6_312_000; // clamped to max_entry_ttl - 1
const PERSISTENT_THRESHOLD: u32 = 3_110_400;
const CREDENTIAL_MIN_TTL: u32 = 518_400; // ~30 days
const INSTANCE_BUMP_AMOUNT: u32 = 120_960; // ~7 days
const INSTANCE_THRESHOLD: u32 = 51_840; // ~3 days

// Maximum number of credentials accepted per `batch_issue_credential` call.
// Each successful row writes two persistent entries (Credential + HashIndex),
// on top of the shared NextTokenId/TotalCredentials writes for the whole
// call. `test_batch_issue_at_max_size_boundary_succeeds` pins this value by
// asserting a full batch succeeds under the test harness's resource limits.
//
// Re-derived against the live networks' own limits (issue #314,
// docs/testing/mainnet-rpc-baselines.md, 2026-11-21). Simulating real batches
// of 1..20 rows on testnet and fitting each resource per row, then solving
// against mainnet's config settings (protocol 29, same as testnet):
//   contract events  384 B/row + 244  vs 16,384  -> 42 rows  (binding)
//   write entries      2/row  + 2    vs 200     -> 99 rows
//   footprint entries  2/row  + 4    vs 400     -> 198 rows
//   write bytes      544 B/row + 328 vs 132,096 -> 242 rows
//   tx size          524 B/row + 752 vs 132,096 -> 250 rows
//   instructions    ~0.53M/row      vs 400M    -> 756 rows
// Events were measured again on 2026-12-31, when `issued_by` was added. It
// also adds about 60 B/row to the write bytes, which stay far from the limit.
// The harness's old ceilings ("write ledger entries: 53 > 50, footprint
// 109 > 100" at 25 rows) are no longer the network's. 20 still holds: it uses
// 48% of the binding events budget, and the fee per credential is the same
// at 1 or 20 rows (it is almost all storage rent), so a larger batch saves
// signatures, not XLM. Raising it (to at most ~32, leaving events margin)
// needs the harness test above updated and a redeploy. Callers with larger
// CSVs split into multiple `batch_issue_credential` calls (chunks).
const MAX_BATCH_SIZE: u32 = 20;

// Issuer profile size caps (see IssuerProfile) — kept small and fixed so an
// issuer's identity binding stays a cheap, bounded-size persistent entry
// rather than an open-ended storage/TTL liability.
const MAX_ISSUER_NAME_LEN: u32 = 64;
const MAX_ISSUER_PROFILE_URI_LEN: u32 = 256;

// Staff wallets one issuer can have at a time. The list is a single entry read
// on every staff call, so the cap bounds both its rent and that read.
const MAX_OPERATORS: u32 = 20;

const UPGRADE_TIMELOCK_LEDGERS: u32 = 120_960;

/// Error codes are never renumbered or reused, so a client decoding a code
/// always gets the meaning it was written for. Retired codes:
///   1  AlreadyInitialized — the owner is set by the constructor at deploy
///      time; there is no `initialize` to call twice.
///   17 IpfsUriTooLarge    — credentials no longer carry a metadata URI; only
///      the credential hash is stored on-chain (review §3.11).
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum ContractError {
    IssuerNotAuthorized = 2,
    CredentialAlreadyExists = 3,
    CredentialNotFound = 4,
    AlreadyRevoked = 5,
    UnauthorizedRevoker = 6,
    NotInitialized = 7,
    SameOwner = 8,
    NoPendingOwner = 9,
    ContractPaused = 10,
    BatchTooLarge = 11,
    EmptyBatch = 12,
    ProfileTooLarge = 13,
    UpgradeNotProposed = 14,
    UpgradeHashMismatch = 15,
    UpgradeTimelockActive = 16,
    /// `expires_at` is not after the ledger time at issuance.
    InvalidExpiry = 18,
    /// `guardian_pause` was called but no guardian is set.
    NoGuardian = 19,
    /// The signing wallet is not one of this issuer's staff wallets.
    NotOperator = 20,
    /// The issuer already has `MAX_OPERATORS` staff wallets.
    TooManyOperators = 21,
    /// An issuer cannot be its own staff wallet.
    InvalidOperator = 22,
}

#[contracttype]
pub enum DataKey {
    Owner,
    PendingOwner,
    NextTokenId,
    Authorized(Address),
    Credential(u64),
    HashIndex(BytesN<32>),
    TotalCredentials,
    StorageVersion,
    Paused,
    IssuerProfile(Address),
    PendingUpgrade,
    Guardian,
    /// The staff wallets of an issuer: `Vec<Address>`, absent when empty.
    Operators(Address),
}

/// An issued credential.
///
/// Only a commitment is stored: `credential_hash` is the SHA-256 of the
/// credential's canonical metadata, which is held privately off-chain. A
/// holder proves a credential by presenting that metadata; anyone can hash it
/// and compare (review §3.11). No personal data and no pointer to it live
/// on-chain.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Credential {
    pub token_id: u64,
    /// The holder's wallet, or `None` if the holder had not linked one when
    /// the credential was issued. Fixed at issuance. The hashed metadata names
    /// the holder either way.
    pub student: Option<Address>,
    /// The institution's main wallet, whoever signed.
    pub issuer: Address,
    /// The wallet that signed: `issuer` itself, or one of its staff wallets.
    /// Stays as it was issued when that staff wallet is later removed.
    pub issued_by: Address,
    pub credential_hash: BytesN<32>,
    pub issued_at: u64,
    /// Ledger timestamp (Unix seconds) after which the credential is expired,
    /// or `None` if it never expires. Fixed at issuance.
    pub expires_at: Option<u64>,
    pub revoked: bool,
}

/// Result of `credential_status`. When a credential is both revoked and
/// expired, `Revoked` wins: revocation is the issuer's explicit decision.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum CredentialStatus {
    Valid = 1,
    Revoked = 2,
    Expired = 3,
    NotFound = 4,
}

/// A single row of a `batch_issue_credential` call. The issuer is shared
/// across the whole batch (see `batch_issue_credential`), so it is not
/// repeated per row.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BatchCredentialInput {
    pub student: Option<Address>,
    pub credential_hash: BytesN<32>,
    pub expires_at: Option<u64>,
}

/// Per-row outcome of a `batch_issue_credential` call. Plain primitives are
/// used instead of `Option<ContractError>` so the shape stays simple and
/// unambiguous to decode off-chain: `token_id` is `0` (never a real token id,
/// which starts at 1) when `success` is `false`, and `error_code` mirrors a
/// `ContractError as u32` value when `success` is `false`, else `0`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BatchIssueResult {
    pub index: u32,
    pub success: bool,
    pub token_id: u64,
    pub error_code: u32,
}

/// Minimal on-chain binding from an authorized issuer's address to a
/// human-readable identity. `name` is a short display handle read directly
/// from chain state (no off-chain fetch needed for a quick trust check);
/// `profile_uri` optionally points to a richer, off-chain-signed issuer
/// profile document for deeper verification. Issuer profiles describe an
/// organisation, not a person, so a public URI is appropriate here.
/// Both fields are length-capped (see MAX_ISSUER_NAME_LEN /
/// MAX_ISSUER_PROFILE_URI_LEN) to keep per-issuer storage/TTL cost small.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IssuerProfile {
    pub name: String,
    pub profile_uri: String,
    pub updated_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PendingUpgrade {
    pub wasm_hash: BytesN<32>,
    pub ready_ledger: u32,
}

// ---------------------------------------------------------------------------
// Events
//
// Typed with #[contractevent] (SDK defaults): the first topic is the struct
// name in snake_case (e.g. `credential_issued`), followed by the fields
// marked #[topic]; the remaining fields are the event data, as a map keyed by
// field name. Indexers decode by name, so adding a data field later does not
// break them.
// ---------------------------------------------------------------------------

/// The contract was deployed with `owner`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Initialized {
    pub owner: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OwnerTransferProposed {
    #[topic]
    pub owner: Address,
    pub new_owner: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OwnerTransferAccepted {
    #[topic]
    pub previous_owner: Address,
    pub new_owner: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OwnerTransferCancelled {
    #[topic]
    pub owner: Address,
    pub new_owner: Address,
}

/// The emergency pause key was set, replaced or (`None`) removed.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuardianChanged {
    pub guardian: Option<Address>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IssuerAuthorized {
    #[topic]
    pub issuer: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IssuerRevoked {
    #[topic]
    pub issuer: Address,
}

/// An issuer let `operator`, a staff wallet, issue in its name.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OperatorAdded {
    #[topic]
    pub issuer: Address,
    #[topic]
    pub operator: Address,
}

/// An issuer took a staff wallet's rights away. Withdrawing the issuer's own
/// authorization removes all its staff wallets and emits only `IssuerRevoked`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OperatorRemoved {
    #[topic]
    pub issuer: Address,
    #[topic]
    pub operator: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IssuerProfileUpdated {
    #[topic]
    pub issuer: Address,
    pub name: String,
    pub profile_uri: String,
    pub updated_at: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CredentialIssued {
    #[topic]
    pub token_id: u64,
    pub student: Option<Address>,
    pub issuer: Address,
    pub issued_by: Address,
    pub credential_hash: BytesN<32>,
    pub expires_at: Option<u64>,
}

/// Summary of one `batch_issue_credential` call; each issued row also emits
/// its own `CredentialIssued`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BatchIssued {
    #[topic]
    pub issuer: Address,
    pub issued_by: Address,
    pub requested: u32,
    pub issued: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CredentialRevoked {
    #[topic]
    pub token_id: u64,
    pub issuer: Address,
    /// The wallet that signed the revocation: `issuer` or a staff wallet.
    pub revoked_by: Address,
}

/// Revocation by the contract owner, not the issuer (`admin_revoke_credential`).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CredentialRevokedByOwner {
    #[topic]
    pub token_id: u64,
    pub owner: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Paused {
    /// The owner or the guardian, whichever paused.
    pub by: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Unpaused {}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct UpgradeProposed {
    pub wasm_hash: BytesN<32>,
    pub ready_ledger: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct UpgradeCancelled {}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Upgraded {
    pub wasm_hash: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Migrated {
    #[topic]
    pub from_version: u32,
    pub to_version: u32,
}

#[contract]
pub struct AcrediaCredential;

/// The owner, set by the constructor. A missing owner can only mean storage
/// was lost, so it fails with a typed error rather than an opaque panic.
fn read_owner(env: &Env) -> Address {
    env.storage()
        .instance()
        .get(&DataKey::Owner)
        .unwrap_or_else(|| panic_with_error!(env, ContractError::NotInitialized))
}

/// Safety net for the instance and code TTL; a no-op unless the program is
/// within INSTANCE_THRESHOLD of archival. The TTL keeper does the routine
/// extension. Called by every public entry point.
fn extend_instance_ttl(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP_AMOUNT);
}

/// Guarantee a credential and its hash index at least CREDENTIAL_MIN_TTL.
fn ensure_credential_ttl(env: &Env, token_id: u64, credential_hash: &BytesN<32>) {
    for key in [
        DataKey::Credential(token_id),
        DataKey::HashIndex(credential_hash.clone()),
    ] {
        env.storage()
            .persistent()
            .extend_ttl(&key, CREDENTIAL_MIN_TTL, CREDENTIAL_MIN_TTL);
    }
}

/// Extend a credential and its hash index to the network maximum.
fn extend_credential_ttl(env: &Env, token_id: u64, credential_hash: &BytesN<32>) {
    for key in [
        DataKey::Credential(token_id),
        DataKey::HashIndex(credential_hash.clone()),
    ] {
        env.storage()
            .persistent()
            .extend_ttl(&key, PERSISTENT_THRESHOLD, PERSISTENT_BUMP_AMOUNT);
    }
}

/// Extend the TTL of the TotalCredentials counter.
fn extend_total_credentials_ttl(env: &Env) {
    env.storage().persistent().extend_ttl(
        &DataKey::TotalCredentials,
        PERSISTENT_THRESHOLD,
        PERSISTENT_BUMP_AMOUNT,
    );
}

/// Extend the TTL of a single issuer's profile entry.
fn extend_issuer_profile_ttl(env: &Env, issuer: &Address) {
    env.storage().persistent().extend_ttl(
        &DataKey::IssuerProfile(issuer.clone()),
        PERSISTENT_THRESHOLD,
        PERSISTENT_BUMP_AMOUNT,
    );
}

fn contract_is_paused(env: &Env) -> bool {
    env.storage()
        .instance()
        .get::<DataKey, bool>(&DataKey::Paused)
        .unwrap_or(false)
}

fn set_paused_by(env: &Env, by: Address) {
    env.storage().instance().set(&DataKey::Paused, &true);
    extend_instance_ttl(env);
    Paused { by }.publish(env);
}

/// Whether `issuer` is authorized, extending the authorization's TTL when it
/// is. Authorizations live in persistent storage only: the instance-storage
/// fallback for deployments that predate persistent authorizations was
/// removed, because every deployment of this code starts fresh.
fn check_and_extend_authorization(env: &Env, issuer: &Address) -> bool {
    let key = DataKey::Authorized(issuer.clone());
    let authorized = env
        .storage()
        .persistent()
        .get::<_, bool>(&key)
        .unwrap_or(false);
    if authorized {
        env.storage()
            .persistent()
            .extend_ttl(&key, PERSISTENT_THRESHOLD, PERSISTENT_BUMP_AMOUNT);
    }
    authorized
}

/// Whether `credential`'s expiry has passed at the current ledger time.
fn is_expired_at(env: &Env, credential: &Credential) -> bool {
    match credential.expires_at {
        Some(expires_at) => env.ledger().timestamp() >= expires_at,
        None => false,
    }
}

/// An expiry must lie in the future when the credential is issued.
fn expiry_is_valid(env: &Env, expires_at: &Option<u64>) -> bool {
    match expires_at {
        Some(expires_at) => *expires_at > env.ledger().timestamp(),
        None => true,
    }
}

/// The issuer's staff wallets, oldest first.
fn read_operators(env: &Env, issuer: &Address) -> Vec<Address> {
    env.storage()
        .persistent()
        .get(&DataKey::Operators(issuer.clone()))
        .unwrap_or_else(|| Vec::new(env))
}

/// Extend the TTL of an issuer's staff list, which must exist.
fn extend_operators_ttl(env: &Env, issuer: &Address) {
    env.storage().persistent().extend_ttl(
        &DataKey::Operators(issuer.clone()),
        PERSISTENT_THRESHOLD,
        PERSISTENT_BUMP_AMOUNT,
    );
}

/// Whether `wallet` is a staff wallet of `issuer`, extending the list's TTL
/// when it is.
fn check_and_extend_operator(env: &Env, issuer: &Address, wallet: &Address) -> bool {
    let is_operator = read_operators(env, issuer).contains(wallet);
    if is_operator {
        extend_operators_ttl(env, issuer);
    }
    is_operator
}

/// Every check on who may issue, for both the issuer and its staff.
///
/// The caller must already have called `signer.require_auth()`.
fn ensure_can_issue(env: &Env, issuer: &Address, signer: &Address) -> Result<(), ContractError> {
    if contract_is_paused(env) {
        return Err(ContractError::ContractPaused);
    }
    // Checked for staff too: they never have more rights than their issuer.
    if !check_and_extend_authorization(env, issuer) {
        return Err(ContractError::IssuerNotAuthorized);
    }
    if signer != issuer && !check_and_extend_operator(env, issuer, signer) {
        return Err(ContractError::NotOperator);
    }
    Ok(())
}

/// Issue one credential for `issuer`, signed by `signer`.
///
/// The caller must already have called `signer.require_auth()`.
fn issue_one(
    env: &Env,
    student: Option<Address>,
    issuer: &Address,
    signer: &Address,
    credential_hash: BytesN<32>,
    expires_at: Option<u64>,
) -> Result<u64, ContractError> {
    ensure_can_issue(env, issuer, signer)?;

    if !expiry_is_valid(env, &expires_at) {
        return Err(ContractError::InvalidExpiry);
    }

    // Reject duplicate hashes to prevent index overwrite.
    if env
        .storage()
        .persistent()
        .has(&DataKey::HashIndex(credential_hash.clone()))
    {
        return Err(ContractError::CredentialAlreadyExists);
    }

    let token_id: u64 = env
        .storage()
        .instance()
        .get(&DataKey::NextTokenId)
        .unwrap_or(1u64);

    let credential = Credential {
        token_id,
        student: student.clone(),
        issuer: issuer.clone(),
        issued_by: signer.clone(),
        credential_hash: credential_hash.clone(),
        issued_at: env.ledger().timestamp(),
        expires_at,
        revoked: false,
    };

    env.storage()
        .persistent()
        .set(&DataKey::Credential(token_id), &credential);
    env.storage()
        .persistent()
        .set(&DataKey::HashIndex(credential_hash.clone()), &token_id);

    // Extend TTL on every write so credentials survive long-term.
    ensure_credential_ttl(env, token_id, &credential_hash);

    env.storage()
        .instance()
        .set(&DataKey::NextTokenId, &(token_id + 1));

    let current: u64 = env
        .storage()
        .persistent()
        .get(&DataKey::TotalCredentials)
        .unwrap_or(0u64);
    env.storage()
        .persistent()
        .set(&DataKey::TotalCredentials, &(current + 1));
    extend_total_credentials_ttl(env);

    // Keep instance storage alive too.
    extend_instance_ttl(env);

    CredentialIssued {
        token_id,
        student,
        issuer: issuer.clone(),
        issued_by: signer.clone(),
        credential_hash,
        expires_at,
    }
    .publish(env);

    Ok(token_id)
}

/// Issue a batch for `issuer`, signed by `signer`.
///
/// The caller must already have called `signer.require_auth()`.
fn issue_batch(
    env: &Env,
    issuer: &Address,
    signer: &Address,
    credentials: Vec<BatchCredentialInput>,
) -> Result<Vec<BatchIssueResult>, ContractError> {
    ensure_can_issue(env, issuer, signer)?;

    if credentials.is_empty() {
        return Err(ContractError::EmptyBatch);
    }

    if credentials.len() > MAX_BATCH_SIZE {
        return Err(ContractError::BatchTooLarge);
    }

    let mut results: Vec<BatchIssueResult> = Vec::new(env);
    // Hashes issued earlier in this same batch — duplicates against these
    // wouldn't yet be visible via `storage().persistent().has(...)`.
    let mut seen_hashes: Vec<BytesN<32>> = Vec::new(env);

    let mut next_token_id: u64 = env
        .storage()
        .instance()
        .get(&DataKey::NextTokenId)
        .unwrap_or(1u64);
    let mut issued_count: u64 = 0;

    for (i, input) in credentials.iter().enumerate() {
        let index = i as u32;

        if !expiry_is_valid(env, &input.expires_at) {
            results.push_back(BatchIssueResult {
                index,
                success: false,
                token_id: 0,
                error_code: ContractError::InvalidExpiry as u32,
            });
            continue;
        }

        let mut duplicate = env
            .storage()
            .persistent()
            .has(&DataKey::HashIndex(input.credential_hash.clone()));
        if !duplicate {
            for seen in seen_hashes.iter() {
                if seen == input.credential_hash {
                    duplicate = true;
                    break;
                }
            }
        }

        if duplicate {
            results.push_back(BatchIssueResult {
                index,
                success: false,
                token_id: 0,
                error_code: ContractError::CredentialAlreadyExists as u32,
            });
            continue;
        }

        let token_id = next_token_id;
        let credential = Credential {
            token_id,
            student: input.student.clone(),
            issuer: issuer.clone(),
            issued_by: signer.clone(),
            credential_hash: input.credential_hash.clone(),
            issued_at: env.ledger().timestamp(),
            expires_at: input.expires_at,
            revoked: false,
        };

        env.storage()
            .persistent()
            .set(&DataKey::Credential(token_id), &credential);
        env.storage().persistent().set(
            &DataKey::HashIndex(input.credential_hash.clone()),
            &token_id,
        );
        ensure_credential_ttl(env, token_id, &input.credential_hash);

        seen_hashes.push_back(input.credential_hash.clone());
        next_token_id += 1;
        issued_count += 1;

        CredentialIssued {
            token_id,
            student: input.student.clone(),
            issuer: issuer.clone(),
            issued_by: signer.clone(),
            credential_hash: input.credential_hash.clone(),
            expires_at: input.expires_at,
        }
        .publish(env);

        results.push_back(BatchIssueResult {
            index,
            success: true,
            token_id,
            error_code: 0,
        });
    }

    if issued_count > 0 {
        env.storage()
            .instance()
            .set(&DataKey::NextTokenId, &next_token_id);

        let current: u64 = env
            .storage()
            .persistent()
            .get(&DataKey::TotalCredentials)
            .unwrap_or(0u64);
        env.storage()
            .persistent()
            .set(&DataKey::TotalCredentials, &(current + issued_count));
        extend_total_credentials_ttl(env);
    }

    extend_instance_ttl(env);

    BatchIssued {
        issuer: issuer.clone(),
        issued_by: signer.clone(),
        requested: credentials.len(),
        issued: issued_count as u32,
    }
    .publish(env);

    Ok(results)
}

/// Revoke a credential for `issuer`, signed by `signer`.
///
/// The caller must already have called `signer.require_auth()`.
fn revoke_as(
    env: &Env,
    token_id: u64,
    issuer: &Address,
    signer: &Address,
) -> Result<(), ContractError> {
    if contract_is_paused(env) {
        return Err(ContractError::ContractPaused);
    }

    let mut credential: Credential = env
        .storage()
        .persistent()
        .get(&DataKey::Credential(token_id))
        .ok_or(ContractError::CredentialNotFound)?;

    if credential.issuer != *issuer {
        return Err(ContractError::UnauthorizedRevoker);
    }
    if !check_and_extend_authorization(env, issuer) {
        return Err(ContractError::IssuerNotAuthorized);
    }
    // Staff can undo only what they signed themselves; the issuer, anything.
    if signer != issuer {
        if !check_and_extend_operator(env, issuer, signer) {
            return Err(ContractError::NotOperator);
        }
        if credential.issued_by != *signer {
            return Err(ContractError::UnauthorizedRevoker);
        }
    }
    if credential.revoked {
        return Err(ContractError::AlreadyRevoked);
    }

    credential.revoked = true;
    env.storage()
        .persistent()
        .set(&DataKey::Credential(token_id), &credential);

    // Extend TTL even on revocation — a revoked credential must remain
    // readable so verifiers know it was revoked (not just missing).
    ensure_credential_ttl(env, token_id, &credential.credential_hash);
    extend_instance_ttl(env);

    CredentialRevoked {
        token_id,
        issuer: issuer.clone(),
        revoked_by: signer.clone(),
    }
    .publish(env);

    Ok(())
}

#[contractimpl]
impl AcrediaCredential {
    /// Runs once, atomically, as part of the deploy transaction, so there is
    /// no window in which another account could claim ownership first
    /// (contracts/SECURITY_AUDIT.md F-1).
    ///
    /// It deliberately does not require `owner`'s signature: the owner is a
    /// multisig account, and requiring it would mean collecting multisig
    /// signatures on the deploy itself. The deploy runbook instead checks
    /// `get_owner()` immediately after deploying; a wrong owner is fixed by
    /// redeploying, before anything has been issued.
    pub fn __constructor(env: Env, owner: Address) {
        env.storage().instance().set(&DataKey::Owner, &owner);
        env.storage().instance().set(&DataKey::NextTokenId, &1u64);
        // No TTL extension: a new entry already gets the network's minimum
        // lifetime, and extending here would bill the deployer for the code.
        Initialized { owner }.publish(&env);
    }

    pub fn get_owner(env: Env) -> Address {
        extend_instance_ttl(&env);
        read_owner(&env)
    }

    pub fn get_pending_owner(env: Env) -> Option<Address> {
        extend_instance_ttl(&env);
        env.storage().instance().get(&DataKey::PendingOwner)
    }

    pub fn transfer_owner(env: Env, new_owner: Address) -> Result<(), ContractError> {
        let owner = read_owner(&env);
        owner.require_auth();

        if owner == new_owner {
            return Err(ContractError::SameOwner);
        }

        env.storage()
            .instance()
            .set(&DataKey::PendingOwner, &new_owner.clone());
        extend_instance_ttl(&env);

        OwnerTransferProposed { owner, new_owner }.publish(&env);

        Ok(())
    }

    pub fn accept_owner(env: Env) -> Result<(), ContractError> {
        let previous_owner = read_owner(&env);
        let pending_owner: Address = env
            .storage()
            .instance()
            .get(&DataKey::PendingOwner)
            .ok_or(ContractError::NoPendingOwner)?;

        pending_owner.require_auth();

        env.storage()
            .instance()
            .set(&DataKey::Owner, &pending_owner.clone());
        env.storage().instance().remove(&DataKey::PendingOwner);
        extend_instance_ttl(&env);

        OwnerTransferAccepted {
            previous_owner,
            new_owner: pending_owner,
        }
        .publish(&env);

        Ok(())
    }

    /// Withdraw an ownership transfer that has not been accepted. Without it, a
    /// transfer proposed to a wrong or lost address could be accepted forever.
    pub fn cancel_owner_transfer(env: Env) -> Result<(), ContractError> {
        let owner = read_owner(&env);
        owner.require_auth();

        let new_owner: Address = env
            .storage()
            .instance()
            .get(&DataKey::PendingOwner)
            .ok_or(ContractError::NoPendingOwner)?;
        env.storage().instance().remove(&DataKey::PendingOwner);
        extend_instance_ttl(&env);

        OwnerTransferCancelled { owner, new_owner }.publish(&env);

        Ok(())
    }

    /// Allow `issuer` to issue credentials. Idempotent: authorizing an issuer
    /// that is already authorized succeeds without emitting an event, so a
    /// retried admin transaction never shows as a failure.
    pub fn authorize_issuer(env: Env, issuer: Address) -> Result<(), ContractError> {
        let owner = read_owner(&env);
        owner.require_auth();

        let key = DataKey::Authorized(issuer.clone());
        let already = env
            .storage()
            .persistent()
            .get::<_, bool>(&key)
            .unwrap_or(false);
        if !already {
            env.storage().persistent().set(&key, &true);
            IssuerAuthorized { issuer }.publish(&env);
        }
        env.storage()
            .persistent()
            .extend_ttl(&key, PERSISTENT_THRESHOLD, PERSISTENT_BUMP_AMOUNT);
        extend_instance_ttl(&env);
        Ok(())
    }

    /// Revoke an issuer's permission to issue and revoke credentials.
    ///
    /// This does not mutate previously issued credentials: they remain
    /// verifiable. While the issuer is not authorized, only the owner can
    /// revoke them (`admin_revoke_credential`), so a stolen or fraudulent
    /// issuer wallet cannot permanently destroy genuine credentials.
    ///
    /// It also removes the issuer's staff wallets, which have to be added again
    /// if the issuer is authorized again.
    ///
    /// Idempotent: revoking an issuer that is not authorized succeeds without
    /// emitting an event.
    pub fn revoke_issuer(env: Env, issuer: Address) -> Result<(), ContractError> {
        let owner = read_owner(&env);
        owner.require_auth();

        let key = DataKey::Authorized(issuer.clone());
        if env.storage().persistent().has(&key) {
            env.storage().persistent().remove(&key);
            // Fail safe: if the same wallet is authorized again, it starts
            // with no staff rather than with a list nobody has checked.
            env.storage()
                .persistent()
                .remove(&DataKey::Operators(issuer.clone()));
            IssuerRevoked { issuer }.publish(&env);
        }

        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn is_authorized_issuer(env: Env, issuer: Address) -> bool {
        extend_instance_ttl(&env);
        check_and_extend_authorization(&env, &issuer)
    }

    /// Publish or update the calling issuer's minimal on-chain identity
    /// binding. Self-service by design (the issuer signs, not the owner) —
    /// authorization (who *can* issue) and profile (how they *identify*) are
    /// deliberately separate concerns. Requires the caller to be currently
    /// authorized, so profile storage can't be spammed by arbitrary
    /// addresses. Revoking an issuer's authorization does not clear their
    /// profile (see revoke_issuer) — past credentials should still resolve
    /// to the identity that issued them — it just blocks further updates
    /// until re-authorized.
    pub fn set_issuer_profile(
        env: Env,
        issuer: Address,
        name: String,
        profile_uri: String,
    ) -> Result<(), ContractError> {
        issuer.require_auth();

        if !check_and_extend_authorization(&env, &issuer) {
            return Err(ContractError::IssuerNotAuthorized);
        }

        if name.len() > MAX_ISSUER_NAME_LEN || profile_uri.len() > MAX_ISSUER_PROFILE_URI_LEN {
            return Err(ContractError::ProfileTooLarge);
        }

        let updated_at = env.ledger().timestamp();
        let profile = IssuerProfile {
            name: name.clone(),
            profile_uri: profile_uri.clone(),
            updated_at,
        };

        env.storage()
            .persistent()
            .set(&DataKey::IssuerProfile(issuer.clone()), &profile);
        extend_issuer_profile_ttl(&env, &issuer);
        extend_instance_ttl(&env);

        IssuerProfileUpdated {
            issuer,
            name,
            profile_uri,
            updated_at,
        }
        .publish(&env);

        Ok(())
    }

    /// Resolve an issuer address to its on-chain identity binding, if any
    /// has been published. Returns `None` for an issuer that never called
    /// `set_issuer_profile` — this is a distinct, weaker state than "not
    /// authorized" (an authorized issuer may simply not have a profile yet).
    pub fn get_issuer_profile(env: Env, issuer: Address) -> Option<IssuerProfile> {
        extend_instance_ttl(&env);
        let profile: IssuerProfile = env
            .storage()
            .persistent()
            .get(&DataKey::IssuerProfile(issuer.clone()))?;
        extend_issuer_profile_ttl(&env, &issuer);
        Some(profile)
    }

    /// Issue a credential, anchoring only `credential_hash`. `student` is the
    /// holder's wallet and is optional: most holders have none, and the hash
    /// already commits to who the credential is about.
    /// `expires_at` (ledger Unix seconds) is optional and fixed at issuance;
    /// it must be in the future.
    pub fn issue_credential(
        env: Env,
        student: Option<Address>,
        issuer: Address,
        credential_hash: BytesN<32>,
        expires_at: Option<u64>,
    ) -> Result<u64, ContractError> {
        issuer.require_auth();

        issue_one(&env, student, &issuer, &issuer, credential_hash, expires_at)
    }

    /// Issue up to `MAX_BATCH_SIZE` credentials from a single issuer in one
    /// call/signature. Unlike `issue_credential`, a bad row (e.g. a duplicate
    /// hash) does not fail the whole call: it is recorded as a failed
    /// `BatchIssueResult` and the remaining rows are still attempted, so
    /// callers get clear per-row success/failure instead of an all-or-nothing
    /// transaction. Only whole-batch problems (unauthenticated/unauthorized
    /// issuer, paused contract, empty batch, batch too large) fail the call
    /// itself via `Result::Err`.
    pub fn batch_issue_credential(
        env: Env,
        issuer: Address,
        credentials: Vec<BatchCredentialInput>,
    ) -> Result<Vec<BatchIssueResult>, ContractError> {
        issuer.require_auth();

        issue_batch(&env, &issuer, &issuer, credentials)
    }

    /// Revoke a credential as the issuer that issued it. The issuer must still
    /// be authorized; see `revoke_issuer`.
    pub fn revoke_credential(
        env: Env,
        token_id: u64,
        issuer: Address,
    ) -> Result<(), ContractError> {
        issuer.require_auth();

        revoke_as(&env, token_id, &issuer, &issuer)
    }

    /// Let a staff wallet issue in this issuer's name, and revoke what it
    /// issued. It gains nothing else: it cannot manage staff wallets or change
    /// the issuer's profile. Only the issuer signs; the staff member's consent
    /// is not needed for a right they can simply not use.
    ///
    /// Idempotent: adding a wallet that is already on the list succeeds without
    /// emitting an event.
    pub fn add_operator(env: Env, issuer: Address, operator: Address) -> Result<(), ContractError> {
        issuer.require_auth();

        if contract_is_paused(&env) {
            return Err(ContractError::ContractPaused);
        }
        if !check_and_extend_authorization(&env, &issuer) {
            return Err(ContractError::IssuerNotAuthorized);
        }
        if operator == issuer {
            return Err(ContractError::InvalidOperator);
        }

        let mut operators = read_operators(&env, &issuer);
        if !operators.contains(&operator) {
            if operators.len() >= MAX_OPERATORS {
                return Err(ContractError::TooManyOperators);
            }
            operators.push_back(operator.clone());
            env.storage()
                .persistent()
                .set(&DataKey::Operators(issuer.clone()), &operators);
            OperatorAdded {
                issuer: issuer.clone(),
                operator,
            }
            .publish(&env);
        }
        extend_operators_ttl(&env, &issuer);
        extend_instance_ttl(&env);
        Ok(())
    }

    /// Take a staff wallet's rights away at once. Credentials it issued stay
    /// valid, and the issuer can still revoke them. Works while paused, so a
    /// stolen staff wallet can be removed during an incident.
    ///
    /// Idempotent: removing a wallet that is not on the list succeeds without
    /// emitting an event.
    pub fn remove_operator(
        env: Env,
        issuer: Address,
        operator: Address,
    ) -> Result<(), ContractError> {
        issuer.require_auth();

        let mut operators = read_operators(&env, &issuer);
        if let Some(index) = operators.first_index_of(&operator) {
            operators.remove(index);
            let key = DataKey::Operators(issuer.clone());
            if operators.is_empty() {
                env.storage().persistent().remove(&key);
            } else {
                env.storage().persistent().set(&key, &operators);
                extend_operators_ttl(&env, &issuer);
            }
            OperatorRemoved { issuer, operator }.publish(&env);
        }
        extend_instance_ttl(&env);
        Ok(())
    }

    /// The staff wallets that can issue for `issuer` now, oldest first.
    pub fn get_operators(env: Env, issuer: Address) -> Vec<Address> {
        let operators = read_operators(&env, &issuer);
        if !operators.is_empty() {
            extend_operators_ttl(&env, &issuer);
        }
        extend_instance_ttl(&env);
        operators
    }

    /// `issue_credential`, signed by one of the issuer's staff wallets. The
    /// credential belongs to `issuer` and records `operator` as `issued_by`.
    pub fn operator_issue(
        env: Env,
        operator: Address,
        student: Option<Address>,
        issuer: Address,
        credential_hash: BytesN<32>,
        expires_at: Option<u64>,
    ) -> Result<u64, ContractError> {
        operator.require_auth();
        issue_one(
            &env,
            student,
            &issuer,
            &operator,
            credential_hash,
            expires_at,
        )
    }

    /// `batch_issue_credential`, signed by one of the issuer's staff wallets.
    pub fn operator_batch_issue(
        env: Env,
        operator: Address,
        issuer: Address,
        credentials: Vec<BatchCredentialInput>,
    ) -> Result<Vec<BatchIssueResult>, ContractError> {
        operator.require_auth();
        issue_batch(&env, &issuer, &operator, credentials)
    }

    /// `revoke_credential`, signed by the staff wallet that issued the
    /// credential. Anything else is for the issuer's own wallet.
    pub fn operator_revoke(
        env: Env,
        operator: Address,
        token_id: u64,
        issuer: Address,
    ) -> Result<(), ContractError> {
        operator.require_auth();
        revoke_as(&env, token_id, &issuer, &operator)
    }

    /// Revoke any credential as the platform. Works while paused, so fraudulent
    /// credentials can be revoked without letting anyone issue again.
    pub fn admin_revoke_credential(env: Env, token_id: u64) -> Result<(), ContractError> {
        let owner = read_owner(&env);
        owner.require_auth();

        let mut credential: Credential = env
            .storage()
            .persistent()
            .get(&DataKey::Credential(token_id))
            .ok_or(ContractError::CredentialNotFound)?;

        if credential.revoked {
            return Err(ContractError::AlreadyRevoked);
        }

        credential.revoked = true;
        env.storage()
            .persistent()
            .set(&DataKey::Credential(token_id), &credential);

        ensure_credential_ttl(&env, token_id, &credential.credential_hash);
        extend_instance_ttl(&env);

        CredentialRevokedByOwner { token_id, owner }.publish(&env);

        Ok(())
    }

    pub fn get_credential(env: Env, token_id: u64) -> Result<Credential, ContractError> {
        let credential: Credential = env
            .storage()
            .persistent()
            .get(&DataKey::Credential(token_id))
            .ok_or(ContractError::CredentialNotFound)?;
        // Extend on every read — anyone requesting a credential implicitly
        // signals it is still needed.
        ensure_credential_ttl(&env, token_id, &credential.credential_hash);
        extend_instance_ttl(&env);
        Ok(credential)
    }

    pub fn verify_credential(env: Env, credential_hash: BytesN<32>) -> Option<Credential> {
        let token_id: u64 = env
            .storage()
            .persistent()
            .get(&DataKey::HashIndex(credential_hash.clone()))?;
        let credential: Credential = env
            .storage()
            .persistent()
            .get(&DataKey::Credential(token_id))?;
        ensure_credential_ttl(&env, token_id, &credential_hash);
        extend_instance_ttl(&env);
        Some(credential)
    }

    pub fn is_revoked(env: Env, token_id: u64) -> bool {
        extend_instance_ttl(&env);
        let maybe: Option<Credential> = env
            .storage()
            .persistent()
            .get::<DataKey, Credential>(&DataKey::Credential(token_id));
        if let Some(ref c) = maybe {
            env.storage().persistent().extend_ttl(
                &DataKey::Credential(token_id),
                CREDENTIAL_MIN_TTL,
                CREDENTIAL_MIN_TTL,
            );
            c.revoked
        } else {
            false
        }
    }

    /// Valid / Revoked / Expired / NotFound in one call. A credential that is
    /// both revoked and expired reports `Revoked`.
    pub fn credential_status(env: Env, token_id: u64) -> CredentialStatus {
        extend_instance_ttl(&env);
        let key = DataKey::Credential(token_id);
        let Some(credential) = env.storage().persistent().get::<_, Credential>(&key) else {
            return CredentialStatus::NotFound;
        };
        env.storage()
            .persistent()
            .extend_ttl(&key, CREDENTIAL_MIN_TTL, CREDENTIAL_MIN_TTL);

        if credential.revoked {
            CredentialStatus::Revoked
        } else if is_expired_at(&env, &credential) {
            CredentialStatus::Expired
        } else {
            CredentialStatus::Valid
        }
    }

    pub fn total_credentials(env: Env) -> u64 {
        extend_instance_ttl(&env);
        let total = env
            .storage()
            .persistent()
            .get(&DataKey::TotalCredentials)
            .unwrap_or(0u64);
        if total > 0 {
            extend_total_credentials_ttl(&env);
        }
        total
    }

    /// Public bump entry-point so anyone can extend the TTL of any credential
    /// without modifying it.  This lets off-chain keepers (or the credential
    /// holder) ensure the data stays alive without requiring issuer authority.
    ///
    /// Returns `Err(CredentialNotFound)` when the token_id does not exist
    /// (including after it has been archived and not yet restored).
    pub fn bump_credential(env: Env, token_id: u64) -> Result<(), ContractError> {
        let credential: Credential = env
            .storage()
            .persistent()
            .get(&DataKey::Credential(token_id))
            .ok_or(ContractError::CredentialNotFound)?;
        extend_credential_ttl(&env, token_id, &credential.credential_hash);
        extend_total_credentials_ttl(&env);
        extend_instance_ttl(&env);
        Ok(())
    }

    /// Emergency circuit breaker for credential state.
    ///
    /// While paused, `issue_credential`, `batch_issue_credential` and
    /// `revoke_credential` fail with `ContractPaused`. Reads, verification and
    /// `bump_credential` keep working, so existing credentials stay verifiable
    /// and alive.
    ///
    /// The owner is *not* paused: `admin_revoke_credential`,
    /// `authorize_issuer`, `revoke_issuer`, ownership transfer, upgrades and
    /// `unpause` all still work. Pause is
    /// therefore no defence against a compromised owner key. See
    /// docs/ops/incident-response.md for when to use it.
    pub fn pause(env: Env) -> Result<(), ContractError> {
        let owner = read_owner(&env);
        owner.require_auth();
        set_paused_by(&env, owner);
        Ok(())
    }

    /// Pause with the guardian key. The owner is a multisig, which takes time
    /// to sign; the guardian is one key that can stop the contract at once and
    /// do nothing else. Only the owner can unpause.
    pub fn guardian_pause(env: Env) -> Result<(), ContractError> {
        let guardian: Address = env
            .storage()
            .instance()
            .get(&DataKey::Guardian)
            .ok_or(ContractError::NoGuardian)?;
        guardian.require_auth();
        set_paused_by(&env, guardian);
        Ok(())
    }

    /// Set, replace or (with `None`) remove the guardian. If its key is
    /// stolen, remove it before unpausing, or it can pause again.
    pub fn set_guardian(env: Env, guardian: Option<Address>) -> Result<(), ContractError> {
        let owner = read_owner(&env);
        owner.require_auth();

        match &guardian {
            Some(address) => env.storage().instance().set(&DataKey::Guardian, address),
            None => env.storage().instance().remove(&DataKey::Guardian),
        }
        extend_instance_ttl(&env);

        GuardianChanged { guardian }.publish(&env);
        Ok(())
    }

    pub fn get_guardian(env: Env) -> Option<Address> {
        extend_instance_ttl(&env);
        env.storage().instance().get(&DataKey::Guardian)
    }

    /// Restore normal operation after an emergency pause.
    pub fn unpause(env: Env) -> Result<(), ContractError> {
        let owner = read_owner(&env);
        owner.require_auth();
        env.storage().instance().set(&DataKey::Paused, &false);
        extend_instance_ttl(&env);
        Unpaused {}.publish(&env);
        Ok(())
    }

    pub fn is_paused(env: Env) -> bool {
        extend_instance_ttl(&env);
        contract_is_paused(&env)
    }

    pub fn propose_upgrade(env: Env, new_wasm_hash: BytesN<32>) -> Result<(), ContractError> {
        let owner = read_owner(&env);
        owner.require_auth();

        let ready_ledger = env
            .ledger()
            .sequence()
            .saturating_add(UPGRADE_TIMELOCK_LEDGERS);

        let pending = PendingUpgrade {
            wasm_hash: new_wasm_hash.clone(),
            ready_ledger,
        };
        env.storage()
            .instance()
            .set(&DataKey::PendingUpgrade, &pending);

        UpgradeProposed {
            wasm_hash: new_wasm_hash,
            ready_ledger,
        }
        .publish(&env);

        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn get_pending_upgrade(env: Env) -> Option<PendingUpgrade> {
        extend_instance_ttl(&env);
        env.storage().instance().get(&DataKey::PendingUpgrade)
    }

    pub fn cancel_upgrade(env: Env) -> Result<(), ContractError> {
        let owner = read_owner(&env);
        owner.require_auth();

        if !env.storage().instance().has(&DataKey::PendingUpgrade) {
            return Err(ContractError::UpgradeNotProposed);
        }

        env.storage().instance().remove(&DataKey::PendingUpgrade);
        UpgradeCancelled {}.publish(&env);

        extend_instance_ttl(&env);
        Ok(())
    }

    /// Upgrade the contract to a new WebAssembly code using a WASM hash.
    pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>) -> Result<(), ContractError> {
        let owner = read_owner(&env);
        owner.require_auth();

        let pending: PendingUpgrade = env
            .storage()
            .instance()
            .get(&DataKey::PendingUpgrade)
            .ok_or(ContractError::UpgradeNotProposed)?;

        if pending.wasm_hash != new_wasm_hash {
            return Err(ContractError::UpgradeHashMismatch);
        }

        if env.ledger().sequence() < pending.ready_ledger {
            return Err(ContractError::UpgradeTimelockActive);
        }

        env.storage().instance().remove(&DataKey::PendingUpgrade);

        Upgraded {
            wasm_hash: new_wasm_hash.clone(),
        }
        .publish(&env);
        env.deployer().update_current_contract_wasm(new_wasm_hash);
        extend_instance_ttl(&env);
        Ok(())
    }

    /// Get the current storage version.
    pub fn get_storage_version(env: Env) -> u32 {
        extend_instance_ttl(&env);
        env.storage()
            .instance()
            .get::<DataKey, u32>(&DataKey::StorageVersion)
            .unwrap_or(1)
    }

    /// Migrate storage schema to the current version.
    pub fn migrate(env: Env) -> Result<(), ContractError> {
        let owner = read_owner(&env);
        owner.require_auth();
        extend_instance_ttl(&env);

        let current_version = env
            .storage()
            .instance()
            .get::<DataKey, u32>(&DataKey::StorageVersion)
            .unwrap_or(1);

        if current_version < 2 {
            // Perform schema / data migration logic here.
            // E.g., initializing/updating storage parameters, etc.
            env.storage()
                .instance()
                .set(&DataKey::StorageVersion, &2u32);
            Migrated {
                from_version: current_version,
                to_version: 2,
            }
            .publish(&env);
        }

        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::testutils::{Address as _, Events};
    // `Event` brings `to_xdr`, used to compare emitted events in full.
    use soroban_sdk::{Event, IntoVal};

    fn setup() -> (Env, Address, Address, Address, Option<Address>) {
        let env = Env::default();
        env.mock_all_auths();
        let owner = Address::generate(&env);
        let contract = env.register(AcrediaCredential, (owner.clone(),));
        let issuer = Address::generate(&env);
        let student = Some(Address::generate(&env));
        // The owner is set by the constructor at registration, exactly as it
        // is at deploy time; there is no separate initialize step.
        env.as_contract(&contract, || {
            AcrediaCredential::authorize_issuer(env.clone(), issuer.clone()).unwrap();
        });
        (env, contract, owner, issuer, student)
    }

    fn dummy_hash(env: &Env, seed: u8) -> BytesN<32> {
        BytesN::from_array(env, &[seed; 32])
    }

    fn dummy_batch_input(env: &Env, seed: u8, student: &Option<Address>) -> BatchCredentialInput {
        BatchCredentialInput {
            student: student.clone(),
            credential_hash: dummy_hash(env, seed),
            expires_at: None,
        }
    }

    /// The most recently emitted event. Tests compare it with an expected
    /// typed event via `Event::to_xdr`, which checks the topics *and* the
    /// named data fields.
    fn last_event(env: &Env) -> soroban_sdk::xdr::ContractEvent {
        env.events().all().events().last().unwrap().clone()
    }

    // Initialization

    // Issuance

    #[test]
    fn test_issue_and_verify() {
        let (env, contract, _, issuer, student) = setup();
        let hash = dummy_hash(&env, 1);

        env.as_contract(&contract, || {
            let token_id = AcrediaCredential::issue_credential(
                env.clone(),
                student.clone(),
                issuer,
                hash.clone(),
                None,
            )
            .unwrap();

            assert_eq!(token_id, 1);
            let cred = AcrediaCredential::verify_credential(env.clone(), hash).unwrap();
            assert_eq!(cred.token_id, 1);
            assert_eq!(cred.student, student);
        });
    }

    #[test]
    fn test_issue_without_a_student_wallet() {
        let (env, contract, _, issuer, _) = setup();
        let client = AcrediaCredentialClient::new(&env, &contract);
        let hash = dummy_hash(&env, 1);

        let token_id = client.issue_credential(&None, &issuer, &hash, &None);

        assert_eq!(
            last_event(&env),
            CredentialIssued {
                token_id,
                student: None,
                issuer: issuer.clone(),
                issued_by: issuer.clone(),
                credential_hash: hash.clone(),
                expires_at: None,
            }
            .to_xdr(&env, &contract)
        );
        let credential = client.get_credential(&token_id);
        assert_eq!(credential.student, None);
        assert_eq!(credential.issuer, issuer);
        assert_eq!(client.verify_credential(&hash), Some(credential));

        // The hash stays unique whether or not a wallet is given.
        let someone = Some(Address::generate(&env));
        assert_eq!(
            client.try_issue_credential(&someone, &issuer, &hash, &None),
            Err(Ok(ContractError::CredentialAlreadyExists))
        );

        client.revoke_credential(&token_id, &issuer);
        assert_eq!(
            client.credential_status(&token_id),
            CredentialStatus::Revoked
        );
    }

    #[test]
    fn test_batch_mixes_students_with_and_without_a_wallet() {
        let (env, contract, _, issuer, student) = setup();
        let client = AcrediaCredentialClient::new(&env, &contract);
        let items = soroban_sdk::vec![
            &env,
            dummy_batch_input(&env, 1, &student),
            dummy_batch_input(&env, 2, &None),
        ];

        let results = client.batch_issue_credential(&issuer, &items);

        assert!(results.iter().all(|row| row.success));
        assert_eq!(client.get_credential(&1).student, student);
        assert_eq!(client.get_credential(&2).student, None);
    }

    #[test]
    fn test_duplicate_hash_rejected() {
        let (env, contract, _, issuer, student) = setup();
        let hash = dummy_hash(&env, 2);

        env.as_contract(&contract, || {
            AcrediaCredential::issue_credential(
                env.clone(),
                student.clone(),
                issuer.clone(),
                hash.clone(),
                None,
            )
            .unwrap();
        });

        env.as_contract(&contract, || {
            let result =
                AcrediaCredential::issue_credential(env.clone(), student, issuer, hash, None);
            assert_eq!(result, Err(ContractError::CredentialAlreadyExists));
        });
    }

    #[test]
    fn property_duplicate_hash_rejected_across_seeded_inputs() {
        for seed in 0u8..12 {
            let (env, contract, _, issuer, student) = setup();
            let hash = dummy_hash(&env, seed.wrapping_add(32));

            env.as_contract(&contract, || {
                AcrediaCredential::issue_credential(
                    env.clone(),
                    student.clone(),
                    issuer.clone(),
                    hash.clone(),
                    None,
                )
                .unwrap();
            });

            env.as_contract(&contract, || {
                let duplicate = AcrediaCredential::issue_credential(
                    env.clone(),
                    student.clone(),
                    issuer.clone(),
                    hash.clone(),
                    None,
                );

                assert_eq!(duplicate, Err(ContractError::CredentialAlreadyExists));
            });
        }
    }

    #[test]
    fn test_unauthorized_issuer_rejected() {
        let (env, contract, _, _, student) = setup();
        let rogue = Address::generate(&env);
        env.as_contract(&contract, || {
            let result = AcrediaCredential::issue_credential(
                env.clone(),
                student,
                rogue,
                dummy_hash(&env, 3),
                None,
            );
            assert_eq!(result, Err(ContractError::IssuerNotAuthorized));
        });
    }

    // Batch issuance

    #[test]
    fn test_batch_issue_success() {
        let (env, contract, _, issuer, student) = setup();
        env.as_contract(&contract, || {
            let items = soroban_sdk::vec![
                &env,
                dummy_batch_input(&env, 40, &student),
                dummy_batch_input(&env, 41, &student),
                dummy_batch_input(&env, 42, &student),
            ];
            let results =
                AcrediaCredential::batch_issue_credential(env.clone(), issuer, items).unwrap();

            assert_eq!(results.len(), 3);
            for i in 0..3u32 {
                let r = results.get(i).unwrap();
                assert!(r.success);
                assert_eq!(r.token_id, (i as u64) + 1);
                assert_eq!(r.error_code, 0);
            }
            assert_eq!(AcrediaCredential::total_credentials(env.clone()), 3);
        });
    }

    #[test]
    fn test_batch_issue_in_batch_duplicate_rejected_others_succeed() {
        let (env, contract, _, issuer, student) = setup();
        env.as_contract(&contract, || {
            let hash_a = dummy_hash(&env, 50);
            let hash_b = dummy_hash(&env, 51);
            let items = soroban_sdk::vec![
                &env,
                BatchCredentialInput {
                    student: student.clone(),
                    credential_hash: hash_a.clone(),
                    expires_at: None,
                },
                BatchCredentialInput {
                    student: student.clone(),
                    credential_hash: hash_a,
                    expires_at: None,
                },
                BatchCredentialInput {
                    student,
                    credential_hash: hash_b,
                    expires_at: None,
                },
            ];

            let results =
                AcrediaCredential::batch_issue_credential(env.clone(), issuer, items).unwrap();
            assert_eq!(results.len(), 3);

            let r0 = results.get(0).unwrap();
            let r1 = results.get(1).unwrap();
            let r2 = results.get(2).unwrap();

            assert!(r0.success);
            assert_eq!(r0.token_id, 1);

            assert!(!r1.success);
            assert_eq!(r1.token_id, 0);
            assert_eq!(r1.error_code, ContractError::CredentialAlreadyExists as u32);

            // The failed row must not have consumed a token id.
            assert!(r2.success);
            assert_eq!(r2.token_id, 2);

            assert_eq!(AcrediaCredential::total_credentials(env.clone()), 2);
        });
    }

    #[test]
    fn test_batch_issue_duplicate_against_existing_storage() {
        let (env, contract, _, issuer, student) = setup();
        let hash_a = dummy_hash(&env, 60);
        env.as_contract(&contract, || {
            AcrediaCredential::issue_credential(
                env.clone(),
                student.clone(),
                issuer.clone(),
                hash_a.clone(),
                None,
            )
            .unwrap();
        });

        env.as_contract(&contract, || {
            let items = soroban_sdk::vec![
                &env,
                BatchCredentialInput {
                    student: student.clone(),
                    credential_hash: hash_a,
                    expires_at: None,
                },
                BatchCredentialInput {
                    student,
                    credential_hash: dummy_hash(&env, 61),
                    expires_at: None,
                },
            ];
            let results =
                AcrediaCredential::batch_issue_credential(env.clone(), issuer, items).unwrap();

            assert!(!results.get(0).unwrap().success);
            let r1 = results.get(1).unwrap();
            assert!(r1.success);
            assert_eq!(r1.token_id, 2);
        });
    }

    #[test]
    fn test_batch_issue_exceeds_max_size_rejected() {
        let (env, contract, _, issuer, student) = setup();
        env.as_contract(&contract, || {
            let mut items: Vec<BatchCredentialInput> = Vec::new(&env);
            for seed in 0..(MAX_BATCH_SIZE + 1) {
                items.push_back(dummy_batch_input(&env, seed as u8, &student));
            }
            let result = AcrediaCredential::batch_issue_credential(env.clone(), issuer, items);
            assert_eq!(result, Err(ContractError::BatchTooLarge));
            assert_eq!(AcrediaCredential::total_credentials(env.clone()), 0);
        });
    }

    #[test]
    fn test_batch_issue_at_max_size_boundary_succeeds() {
        let (env, contract, _, issuer, student) = setup();
        env.as_contract(&contract, || {
            let mut items: Vec<BatchCredentialInput> = Vec::new(&env);
            for seed in 0..MAX_BATCH_SIZE {
                items.push_back(dummy_batch_input(&env, seed as u8, &student));
            }
            let results =
                AcrediaCredential::batch_issue_credential(env.clone(), issuer, items).unwrap();
            assert_eq!(results.len(), MAX_BATCH_SIZE);
            assert_eq!(
                AcrediaCredential::total_credentials(env.clone()),
                MAX_BATCH_SIZE as u64
            );
        });
    }

    #[test]
    fn test_batch_issue_empty_rejected() {
        let (env, contract, _, issuer, _) = setup();
        env.as_contract(&contract, || {
            let items: Vec<BatchCredentialInput> = Vec::new(&env);
            let result = AcrediaCredential::batch_issue_credential(env.clone(), issuer, items);
            assert_eq!(result, Err(ContractError::EmptyBatch));
        });
    }

    #[test]
    fn test_batch_issue_pause_blocks() {
        let (env, contract, _, issuer, student) = setup();
        env.as_contract(&contract, || {
            AcrediaCredential::pause(env.clone()).unwrap();
            let items = soroban_sdk::vec![&env, dummy_batch_input(&env, 70, &student)];
            let result = AcrediaCredential::batch_issue_credential(env.clone(), issuer, items);
            assert_eq!(result, Err(ContractError::ContractPaused));
        });
    }

    #[test]
    fn test_batch_issue_unauthorized_issuer_rejected() {
        let (env, contract, _, _, student) = setup();
        let rogue = Address::generate(&env);
        env.as_contract(&contract, || {
            let items = soroban_sdk::vec![&env, dummy_batch_input(&env, 71, &student)];
            let result = AcrediaCredential::batch_issue_credential(env.clone(), rogue, items);
            assert_eq!(result, Err(ContractError::IssuerNotAuthorized));
        });
    }

    #[test]
    fn test_batch_issue_requires_issuer_auth() {
        let (env, contract, _, issuer, student) = setup();
        let client = AcrediaCredentialClient::new(&env, &contract);
        let items = soroban_sdk::vec![&env, dummy_batch_input(&env, 72, &student)];

        env.set_auths(&[]);
        assert!(client.try_batch_issue_credential(&issuer, &items).is_err());

        env.mock_all_auths();
        assert_eq!(client.total_credentials(), 0);
    }

    #[test]
    fn test_batch_issue_token_ids_interleave_with_single_issue() {
        let (env, contract, _, issuer, student) = setup();

        // Each call below is its own env.as_contract frame — matching the
        // setup() comment's rule that mock_all_auths() errors on a second
        // require_auth() for the same address within one synthetic frame.
        let id1 = env.as_contract(&contract, || {
            AcrediaCredential::issue_credential(
                env.clone(),
                student.clone(),
                issuer.clone(),
                dummy_hash(&env, 80),
                None,
            )
            .unwrap()
        });
        assert_eq!(id1, 1);

        let results = env.as_contract(&contract, || {
            let items = soroban_sdk::vec![
                &env,
                dummy_batch_input(&env, 81, &student),
                dummy_batch_input(&env, 82, &student),
            ];
            AcrediaCredential::batch_issue_credential(env.clone(), issuer.clone(), items).unwrap()
        });
        assert_eq!(results.get(0).unwrap().token_id, 2);
        assert_eq!(results.get(1).unwrap().token_id, 3);

        let id4 = env.as_contract(&contract, || {
            AcrediaCredential::issue_credential(
                env.clone(),
                student,
                issuer,
                dummy_hash(&env, 83),
                None,
            )
            .unwrap()
        });
        assert_eq!(id4, 4);
    }

    #[test]
    fn test_batch_issue_emits_batch_summary_event() {
        let (env, contract, _, issuer, student) = setup();
        env.as_contract(&contract, || {
            let items = soroban_sdk::vec![
                &env,
                dummy_batch_input(&env, 90, &student),
                dummy_batch_input(&env, 91, &student),
            ];
            AcrediaCredential::batch_issue_credential(env.clone(), issuer.clone(), items).unwrap();
        });

        assert_eq!(
            last_event(&env),
            BatchIssued {
                issuer: issuer.clone(),
                issued_by: issuer,
                requested: 2,
                issued: 2,
            }
            .to_xdr(&env, &contract)
        );
    }

    // Revocation

    #[test]
    fn test_revoke_credential() {
        let (env, contract, _, issuer, student) = setup();
        let hash = dummy_hash(&env, 4);
        let token_id = env.as_contract(&contract, || {
            let token_id = AcrediaCredential::issue_credential(
                env.clone(),
                student,
                issuer.clone(),
                hash,
                None,
            )
            .unwrap();

            assert!(!AcrediaCredential::is_revoked(env.clone(), token_id));
            token_id
        });

        env.as_contract(&contract, || {
            AcrediaCredential::revoke_credential(env.clone(), token_id, issuer).unwrap();
            assert!(AcrediaCredential::is_revoked(env.clone(), token_id));
        });
    }

    #[test]
    fn test_double_revoke_rejected() {
        let (env, contract, _, issuer, student) = setup();
        let token_id = env.as_contract(&contract, || {
            let token_id = AcrediaCredential::issue_credential(
                env.clone(),
                student,
                issuer.clone(),
                dummy_hash(&env, 5),
                None,
            )
            .unwrap();
            token_id
        });

        env.as_contract(&contract, || {
            AcrediaCredential::revoke_credential(env.clone(), token_id, issuer.clone()).unwrap();
        });

        env.as_contract(&contract, || {
            assert_eq!(
                AcrediaCredential::revoke_credential(env.clone(), token_id, issuer),
                Err(ContractError::AlreadyRevoked)
            );
        });
    }

    #[test]
    fn test_unauthorized_revoker_rejected() {
        let (env, contract, _, issuer, student) = setup();
        let rogue = Address::generate(&env);
        let token_id = env.as_contract(&contract, || {
            let token_id = AcrediaCredential::issue_credential(
                env.clone(),
                student,
                issuer,
                dummy_hash(&env, 6),
                None,
            )
            .unwrap();
            token_id
        });

        env.as_contract(&contract, || {
            assert_eq!(
                AcrediaCredential::revoke_credential(env.clone(), token_id, rogue),
                Err(ContractError::UnauthorizedRevoker)
            );
        });
    }

    #[test]
    fn test_admin_revoke_credential() {
        let (env, contract, _, issuer, student) = setup();
        let token_id = env.as_contract(&contract, || {
            AcrediaCredential::issue_credential(
                env.clone(),
                student,
                issuer,
                dummy_hash(&env, 20),
                None,
            )
            .unwrap()
        });

        env.as_contract(&contract, || {
            AcrediaCredential::admin_revoke_credential(env.clone(), token_id).unwrap();
            assert!(AcrediaCredential::is_revoked(env.clone(), token_id));
        });
    }

    #[test]
    fn test_admin_revoke_works_after_issuer_deauthorized() {
        let (env, contract, _, issuer, student) = setup();
        let token_id = env.as_contract(&contract, || {
            AcrediaCredential::issue_credential(
                env.clone(),
                student,
                issuer.clone(),
                dummy_hash(&env, 21),
                None,
            )
            .unwrap()
        });

        env.as_contract(&contract, || {
            AcrediaCredential::revoke_issuer(env.clone(), issuer).unwrap();
        });

        env.as_contract(&contract, || {
            AcrediaCredential::admin_revoke_credential(env.clone(), token_id).unwrap();
            assert!(AcrediaCredential::is_revoked(env.clone(), token_id));
        });
    }

    #[test]
    fn test_admin_revoke_requires_owner_auth() {
        let (env, contract, _, issuer, student) = setup();
        let client = AcrediaCredentialClient::new(&env, &contract);
        let token_id = env.as_contract(&contract, || {
            AcrediaCredential::issue_credential(
                env.clone(),
                student,
                issuer,
                dummy_hash(&env, 22),
                None,
            )
            .unwrap()
        });

        env.set_auths(&[]);
        assert!(client.try_admin_revoke_credential(&token_id).is_err());

        env.mock_all_auths();
        assert!(!client.is_revoked(&token_id));
    }

    #[test]
    fn test_admin_revoke_nonexistent_rejected() {
        let (env, contract, _, _, _) = setup();
        env.as_contract(&contract, || {
            assert_eq!(
                AcrediaCredential::admin_revoke_credential(env.clone(), 999),
                Err(ContractError::CredentialNotFound)
            );
        });
    }

    #[test]
    fn test_admin_revoke_already_revoked_rejected() {
        let (env, contract, _, issuer, student) = setup();
        let token_id = env.as_contract(&contract, || {
            AcrediaCredential::issue_credential(
                env.clone(),
                student,
                issuer.clone(),
                dummy_hash(&env, 23),
                None,
            )
            .unwrap()
        });

        env.as_contract(&contract, || {
            AcrediaCredential::revoke_credential(env.clone(), token_id, issuer).unwrap();
        });

        env.as_contract(&contract, || {
            assert_eq!(
                AcrediaCredential::admin_revoke_credential(env.clone(), token_id),
                Err(ContractError::AlreadyRevoked)
            );
        });
    }

    #[test]
    fn test_admin_revoke_emits_distinct_event() {
        let (env, contract, owner, issuer, student) = setup();
        let token_id = env.as_contract(&contract, || {
            AcrediaCredential::issue_credential(
                env.clone(),
                student,
                issuer,
                dummy_hash(&env, 24),
                None,
            )
            .unwrap()
        });

        env.as_contract(&contract, || {
            AcrediaCredential::admin_revoke_credential(env.clone(), token_id).unwrap();
        });

        assert_eq!(
            last_event(&env),
            CredentialRevokedByOwner { token_id, owner }.to_xdr(&env, &contract)
        );
    }

    #[test]
    fn property_only_issuer_can_revoke_seeded_credentials() {
        for seed in 0u8..12 {
            let (env, contract, _, issuer, student) = setup();
            let rogue = Address::generate(&env);
            let token_id = env.as_contract(&contract, || {
                AcrediaCredential::issue_credential(
                    env.clone(),
                    student.clone(),
                    issuer.clone(),
                    dummy_hash(&env, seed.wrapping_add(48)),
                    None,
                )
                .unwrap()
            });

            env.as_contract(&contract, || {
                assert_eq!(
                    AcrediaCredential::revoke_credential(env.clone(), token_id, rogue.clone()),
                    Err(ContractError::UnauthorizedRevoker)
                );

                AcrediaCredential::revoke_credential(env.clone(), token_id, issuer.clone())
                    .unwrap();
                assert!(AcrediaCredential::is_revoked(env.clone(), token_id));
            });
        }
    }

    #[test]
    fn test_get_credential_not_found() {
        let (env, contract, _, _, _) = setup();
        env.as_contract(&contract, || {
            assert_eq!(
                AcrediaCredential::get_credential(env.clone(), 999),
                Err(ContractError::CredentialNotFound)
            );
        });
    }

    // Events

    #[test]
    fn test_credential_issued_event() {
        let (env, contract, _, issuer, student) = setup();
        let hash = dummy_hash(&env, 7);

        let token_id = env.as_contract(&contract, || {
            AcrediaCredential::issue_credential(
                env.clone(),
                student.clone(),
                issuer.clone(),
                hash.clone(),
                None,
            )
            .unwrap()
        });

        assert_eq!(
            last_event(&env),
            CredentialIssued {
                token_id,
                student,
                issuer: issuer.clone(),
                issued_by: issuer.clone(),
                credential_hash: hash,
                expires_at: None,
            }
            .to_xdr(&env, &contract)
        );
    }

    #[test]
    fn test_credential_revoked_event() {
        let (env, contract, _, issuer, student) = setup();
        let token_id = env.as_contract(&contract, || {
            let token_id = AcrediaCredential::issue_credential(
                env.clone(),
                student,
                issuer.clone(),
                dummy_hash(&env, 8),
                None,
            )
            .unwrap();
            token_id
        });
        env.as_contract(&contract, || {
            AcrediaCredential::revoke_credential(env.clone(), token_id, issuer.clone()).unwrap();
        });

        assert_eq!(
            last_event(&env),
            CredentialRevoked {
                token_id,
                issuer: issuer.clone(),
                revoked_by: issuer
            }
            .to_xdr(&env, &contract)
        );
    }

    #[test]
    fn test_issuer_authorized_event() {
        let env = Env::default();
        env.mock_all_auths();
        let owner = Address::generate(&env);
        let contract = env.register(AcrediaCredential, (owner.clone(),));
        let issuer = Address::generate(&env);
        env.as_contract(&contract, || {
            AcrediaCredential::authorize_issuer(env.clone(), issuer.clone()).unwrap();
        });

        assert_eq!(
            last_event(&env),
            IssuerAuthorized { issuer }.to_xdr(&env, &contract)
        );
    }

    #[test]
    fn test_issuer_revoked_event() {
        let env = Env::default();
        env.mock_all_auths();
        let owner = Address::generate(&env);
        let contract = env.register(AcrediaCredential, (owner.clone(),));
        let issuer = Address::generate(&env);
        env.as_contract(&contract, || {
            AcrediaCredential::authorize_issuer(env.clone(), issuer.clone()).unwrap();
        });
        env.as_contract(&contract, || {
            AcrediaCredential::revoke_issuer(env.clone(), issuer.clone()).unwrap();
        });

        assert_eq!(
            last_event(&env),
            IssuerRevoked { issuer }.to_xdr(&env, &contract)
        );
    }

    #[test]
    fn test_revoke_never_authorized_issuer_emits_no_event() {
        let env = Env::default();
        env.mock_all_auths();
        let owner = Address::generate(&env);
        let contract = env.register(AcrediaCredential, (owner.clone(),));
        let stranger = Address::generate(&env);

        env.as_contract(&contract, || {
            AcrediaCredential::revoke_issuer(env.clone(), stranger).unwrap();
        });

        assert!(env.events().all().events().is_empty());
    }

    #[test]
    fn test_revoke_authorized_issuer_emits_event_and_deauthorizes() {
        let (env, contract, _, issuer, _) = setup();

        assert!(env.as_contract(&contract, || {
            AcrediaCredential::is_authorized_issuer(env.clone(), issuer.clone())
        }));

        env.as_contract(&contract, || {
            AcrediaCredential::revoke_issuer(env.clone(), issuer.clone()).unwrap();
        });

        assert_eq!(
            last_event(&env),
            IssuerRevoked {
                issuer: issuer.clone()
            }
            .to_xdr(&env, &contract)
        );
        assert!(!env.as_contract(&contract, || {
            AcrediaCredential::is_authorized_issuer(env.clone(), issuer)
        }));
    }

    // Issuer profile

    /// Builds a length-`len` ASCII string without needing `alloc`/`std` —
    /// unlike proptest_invariants below, this module isn't linked against
    /// them, so no `.repeat()`/`format!`. The buffer is sized to one byte
    /// past the largest cap it is used to test (the issuer profile URI cap),
    /// so raising a cap doesn't silently overflow the `[..len]` slice.
    fn dummy_long_str(env: &Env, len: usize) -> String {
        const BUF_LEN: usize = MAX_ISSUER_PROFILE_URI_LEN as usize + 1;
        const BUF: [u8; BUF_LEN] = [b'a'; BUF_LEN];
        String::from_str(env, core::str::from_utf8(&BUF[..len]).unwrap())
    }

    #[test]
    fn test_set_and_get_issuer_profile() {
        let (env, contract, _, issuer, _) = setup();
        env.as_contract(&contract, || {
            let name = String::from_str(&env, "Acredia University");
            let uri = String::from_str(&env, "ipfs://bafy-profile");
            AcrediaCredential::set_issuer_profile(
                env.clone(),
                issuer.clone(),
                name.clone(),
                uri.clone(),
            )
            .unwrap();

            let profile = AcrediaCredential::get_issuer_profile(env.clone(), issuer).unwrap();
            assert_eq!(profile.name, name);
            assert_eq!(profile.profile_uri, uri);
            assert_eq!(profile.updated_at, env.ledger().timestamp());
        });
    }

    #[test]
    fn test_get_issuer_profile_none_when_unset() {
        let (env, contract, _, issuer, _) = setup();
        env.as_contract(&contract, || {
            assert!(AcrediaCredential::get_issuer_profile(env.clone(), issuer).is_none());
        });
    }

    #[test]
    fn test_set_issuer_profile_emits_event() {
        let (env, contract, _, issuer, _) = setup();
        env.as_contract(&contract, || {
            AcrediaCredential::set_issuer_profile(
                env.clone(),
                issuer.clone(),
                String::from_str(&env, "Acredia University"),
                String::from_str(&env, "ipfs://bafy-profile"),
            )
            .unwrap();
        });

        assert_eq!(
            last_event(&env),
            IssuerProfileUpdated {
                issuer,
                name: String::from_str(&env, "Acredia University"),
                profile_uri: String::from_str(&env, "ipfs://bafy-profile"),
                updated_at: env.ledger().timestamp(),
            }
            .to_xdr(&env, &contract)
        );
    }

    #[test]
    fn test_set_issuer_profile_update_overwrites_previous() {
        let (env, contract, _, issuer, _) = setup();
        env.as_contract(&contract, || {
            AcrediaCredential::set_issuer_profile(
                env.clone(),
                issuer.clone(),
                String::from_str(&env, "Old Name"),
                String::from_str(&env, "ipfs://old"),
            )
            .unwrap();
        });
        env.as_contract(&contract, || {
            AcrediaCredential::set_issuer_profile(
                env.clone(),
                issuer.clone(),
                String::from_str(&env, "New Name"),
                String::from_str(&env, "ipfs://new"),
            )
            .unwrap();
        });

        env.as_contract(&contract, || {
            let profile = AcrediaCredential::get_issuer_profile(env.clone(), issuer).unwrap();
            assert_eq!(profile.name, String::from_str(&env, "New Name"));
            assert_eq!(profile.profile_uri, String::from_str(&env, "ipfs://new"));
        });
    }

    #[test]
    fn test_set_issuer_profile_requires_authorized_issuer() {
        let (env, contract, _, _, _) = setup();
        let rogue = Address::generate(&env);
        env.as_contract(&contract, || {
            let result = AcrediaCredential::set_issuer_profile(
                env.clone(),
                rogue,
                String::from_str(&env, "Fake U"),
                String::from_str(&env, ""),
            );
            assert_eq!(result, Err(ContractError::IssuerNotAuthorized));
        });
    }

    #[test]
    fn test_set_issuer_profile_rejects_oversized_name() {
        let (env, contract, _, issuer, _) = setup();
        env.as_contract(&contract, || {
            let long_name = dummy_long_str(&env, (MAX_ISSUER_NAME_LEN + 1) as usize);
            let result = AcrediaCredential::set_issuer_profile(
                env.clone(),
                issuer,
                long_name,
                String::from_str(&env, ""),
            );
            assert_eq!(result, Err(ContractError::ProfileTooLarge));
        });
    }

    #[test]
    fn test_set_issuer_profile_rejects_oversized_uri() {
        let (env, contract, _, issuer, _) = setup();
        env.as_contract(&contract, || {
            let long_uri = dummy_long_str(&env, (MAX_ISSUER_PROFILE_URI_LEN + 1) as usize);
            let result = AcrediaCredential::set_issuer_profile(
                env.clone(),
                issuer,
                String::from_str(&env, "Fine"),
                long_uri,
            );
            assert_eq!(result, Err(ContractError::ProfileTooLarge));
        });
    }

    #[test]
    fn test_set_issuer_profile_requires_issuer_auth() {
        let (env, contract, _, issuer, _) = setup();
        let client = AcrediaCredentialClient::new(&env, &contract);
        let name = String::from_str(&env, "Acredia University");
        let uri = String::from_str(&env, "ipfs://bafy-profile");

        env.set_auths(&[]);
        assert!(client.try_set_issuer_profile(&issuer, &name, &uri).is_err());

        env.mock_all_auths();
        assert!(client.get_issuer_profile(&issuer).is_none());
    }

    #[test]
    fn test_issuer_profile_survives_revocation_but_blocks_further_updates() {
        let (env, contract, _, issuer, _) = setup();
        env.as_contract(&contract, || {
            AcrediaCredential::set_issuer_profile(
                env.clone(),
                issuer.clone(),
                String::from_str(&env, "Acredia University"),
                String::from_str(&env, "ipfs://bafy-profile"),
            )
            .unwrap();
        });

        env.as_contract(&contract, || {
            AcrediaCredential::revoke_issuer(env.clone(), issuer.clone()).unwrap();
        });

        env.as_contract(&contract, || {
            // Past identity binding is still resolvable after revocation...
            let profile =
                AcrediaCredential::get_issuer_profile(env.clone(), issuer.clone()).unwrap();
            assert_eq!(profile.name, String::from_str(&env, "Acredia University"));

            // ...but the now-unauthorized issuer can no longer update it.
            let result = AcrediaCredential::set_issuer_profile(
                env.clone(),
                issuer,
                String::from_str(&env, "New Name"),
                String::from_str(&env, "ipfs://new"),
            );
            assert_eq!(result, Err(ContractError::IssuerNotAuthorized));
        });
    }

    // ipfs_uri length cap (audit F-7)

    // Totals

    #[test]
    fn test_total_credentials() {
        let (env, contract, _, issuer, student) = setup();
        env.as_contract(&contract, || {
            assert_eq!(AcrediaCredential::total_credentials(env.clone()), 0);

            AcrediaCredential::issue_credential(
                env.clone(),
                student.clone(),
                issuer.clone(),
                dummy_hash(&env, 9),
                None,
            )
            .unwrap();
        });
        env.as_contract(&contract, || {
            AcrediaCredential::issue_credential(
                env.clone(),
                student,
                issuer,
                dummy_hash(&env, 10),
                None,
            )
            .unwrap();

            assert_eq!(AcrediaCredential::total_credentials(env.clone()), 2);
        });
    }

    // ---------------------------------------------------------------------------
    // TTL / archival tests
    // ---------------------------------------------------------------------------

    /// Issue a credential, advance the ledger sequence past the default
    /// min_persistent_entry_ttl (4 096 ledgers), and assert the entry is still
    /// retrievable.  This would fail if extend_ttl were not called, because the
    /// Soroban test environment enforces TTL expiry when the sequence advances.
    #[test]
    fn test_credential_survives_large_ledger_advance() {
        use soroban_sdk::testutils::Ledger;

        let (env, contract, _, issuer, student) = setup();
        let hash = dummy_hash(&env, 20);

        // Issue the credential at ledger sequence 0.
        let token_id = env.as_contract(&contract, || {
            AcrediaCredential::issue_credential(
                env.clone(),
                student.clone(),
                issuer.clone(),
                hash.clone(),
                None,
            )
            .unwrap()
        });

        // Advance well past min_persistent_entry_ttl (4 096) but within
        // PERSISTENT_BUMP_AMOUNT (6_312_000).  We use a value that is larger
        // than the minimum TTL yet smaller than the bump, proving the entry was
        // extended beyond the minimum.
        env.ledger().set_sequence_number(5_000_000);

        // The credential must still be readable after the advance.
        env.as_contract(&contract, || {
            let cred = AcrediaCredential::verify_credential(env.clone(), hash.clone())
                .expect("credential must survive large ledger advance");
            assert_eq!(cred.token_id, token_id);
            assert_eq!(cred.student, student);
            assert!(!cred.revoked);

            // get_credential should also work.
            let cred2 = AcrediaCredential::get_credential(env.clone(), token_id)
                .expect("get_credential must survive large ledger advance");
            assert_eq!(cred2.token_id, token_id);
        });
    }

    #[test]
    fn property_credentials_survive_large_ledger_advances() {
        use soroban_sdk::testutils::Ledger;

        for seed in 0u8..8 {
            let (env, contract, _, issuer, student) = setup();
            let hash = dummy_hash(&env, seed.wrapping_add(80));

            let token_id = env.as_contract(&contract, || {
                AcrediaCredential::issue_credential(
                    env.clone(),
                    student.clone(),
                    issuer.clone(),
                    hash.clone(),
                    None,
                )
                .unwrap()
            });

            if seed % 2 == 1 {
                env.as_contract(&contract, || {
                    AcrediaCredential::revoke_credential(env.clone(), token_id, issuer.clone())
                        .unwrap();
                });
            }

            env.ledger()
                .set_sequence_number(5_000_000 + u32::from(seed) * 10_000);

            env.as_contract(&contract, || {
                let credential = AcrediaCredential::get_credential(env.clone(), token_id)
                    .expect("credential must survive large ledger advance");
                assert_eq!(credential.token_id, token_id);
                assert_eq!(credential.student, student);
                assert_eq!(credential.revoked, seed % 2 == 1);

                let verified = AcrediaCredential::verify_credential(env.clone(), hash.clone())
                    .expect("credential hash must remain indexed across TTL extensions");
                assert_eq!(verified.token_id, token_id);
            });
        }
    }

    /// Verify that a *revoked* credential is still retrievable after a large
    /// ledger advance so verifiers can distinguish "revoked" from "missing".
    #[test]
    fn test_revoked_credential_survives_large_ledger_advance() {
        use soroban_sdk::testutils::Ledger;

        let (env, contract, _, issuer, student) = setup();
        let hash = dummy_hash(&env, 21);

        let token_id = env.as_contract(&contract, || {
            AcrediaCredential::issue_credential(
                env.clone(),
                student,
                issuer.clone(),
                hash.clone(),
                None,
            )
            .unwrap()
        });

        env.as_contract(&contract, || {
            AcrediaCredential::revoke_credential(env.clone(), token_id, issuer).unwrap();
        });

        env.ledger().set_sequence_number(5_000_000);

        env.as_contract(&contract, || {
            let cred = AcrediaCredential::get_credential(env.clone(), token_id)
                .expect("revoked credential must survive large ledger advance");
            assert!(cred.revoked, "credential should be marked revoked");
        });
    }

    /// bump_credential must succeed and keep the entry alive past a large
    /// simulated ledger advance even when called by an unprivileged party.
    #[test]
    fn test_bump_credential_extends_ttl() {
        use soroban_sdk::testutils::Ledger;

        let (env, contract, _, issuer, student) = setup();
        let hash = dummy_hash(&env, 22);

        let token_id = env.as_contract(&contract, || {
            AcrediaCredential::issue_credential(env.clone(), student, issuer, hash.clone(), None)
                .unwrap()
        });

        // Advance to just before the natural expiry without extending.
        env.ledger().set_sequence_number(4_000_000);

        // An unprivileged bump (no auth required) should extend the TTL.
        env.as_contract(&contract, || {
            AcrediaCredential::bump_credential(env.clone(), token_id)
                .expect("bump_credential must succeed");
        });

        // Advance again past the original issue TTL to confirm the bump worked.
        env.ledger().set_sequence_number(5_500_000);

        env.as_contract(&contract, || {
            AcrediaCredential::get_credential(env.clone(), token_id)
                .expect("credential must be readable after bump");
        });
    }

    /// bump_credential returns CredentialNotFound for unknown token ids.
    #[test]
    fn test_bump_credential_not_found() {
        let (env, contract, _, _, _) = setup();
        env.as_contract(&contract, || {
            assert_eq!(
                AcrediaCredential::bump_credential(env.clone(), 9999),
                Err(ContractError::CredentialNotFound)
            );
        });
    }

    // ---------------------------------------------------------------------------
    // Program (instance + code) rent
    // ---------------------------------------------------------------------------

    const MAX_ENTRY_TTL: u32 = 3_110_400;
    const MAINNET_MIN_PERSISTENT_TTL: u32 = 2_073_600;
    const TESTNET_MIN_PERSISTENT_TTL: u32 = 120_960;

    /// The built WASM, deployed under a real network's TTL limits.
    fn deploy_wasm(min_persistent_ttl: u32) -> (Env, Address, Address) {
        use soroban_sdk::testutils::Ledger;
        let env = Env::default();
        env.mock_all_auths();
        // The SDK's setter adds 1; the network's limit counts the current ledger.
        env.ledger().set_max_entry_ttl(MAX_ENTRY_TTL - 1);
        env.ledger()
            .set_min_persistent_entry_ttl(min_persistent_ttl);
        let owner = Address::generate(&env);
        let wasm: &[u8] = include_bytes!("../target/wasm32v1-none/release/acredia_stellar.wasm");
        let contract = env.register(wasm, (owner.clone(),));
        (env, contract, owner)
    }

    fn program_ttl(env: &Env, contract: &Address) -> (u32, u32) {
        use soroban_sdk::testutils::Deployer;
        (
            env.deployer().get_contract_instance_ttl(contract),
            env.deployer().get_contract_code_ttl(contract),
        )
    }

    /// Deploying, and then using, the contract must not buy program lifetime:
    /// that rent is charged on the code's in-memory size.
    #[test]
    fn test_deploy_and_calls_do_not_extend_program_ttl() {
        for min_ttl in [MAINNET_MIN_PERSISTENT_TTL, TESTNET_MIN_PERSISTENT_TTL] {
            let (env, contract, owner) = deploy_wasm(min_ttl);
            let fresh = program_ttl(&env, &contract);
            assert_eq!(fresh, (min_ttl - 1, min_ttl - 1));

            let client = AcrediaCredentialClient::new(&env, &contract);
            let issuer = Address::generate(&env);
            let student = Some(Address::generate(&env));
            client.authorize_issuer(&issuer);
            let id = client.issue_credential(&student, &issuer, &dummy_hash(&env, 1), &None);
            client.bump_credential(&id);
            client.revoke_credential(&id, &issuer);
            assert_eq!(client.get_owner(), owner);
            assert_eq!(client.total_credentials(), 1);
            assert_eq!(program_ttl(&env, &contract), fresh);
        }
    }

    /// If the keeper stops, use of the contract alone keeps the program alive,
    /// and the call that does so pays for days, not months.
    #[test]
    fn test_calls_near_expiry_extend_program_ttl_by_days() {
        use soroban_sdk::testutils::Ledger;
        for min_ttl in [MAINNET_MIN_PERSISTENT_TTL, TESTNET_MIN_PERSISTENT_TTL] {
            let (env, contract, _) = deploy_wasm(min_ttl);
            let client = AcrediaCredentialClient::new(&env, &contract);
            let start = env.ledger().sequence();

            // One ledger before the threshold: still nothing to pay.
            env.ledger()
                .set_sequence_number(start + min_ttl - 1 - INSTANCE_THRESHOLD - 1);
            client.total_credentials();
            assert_eq!(program_ttl(&env, &contract).1, INSTANCE_THRESHOLD + 1);

            env.ledger()
                .set_sequence_number(start + min_ttl - 1 - INSTANCE_THRESHOLD + 1);
            client.total_credentials();
            assert_eq!(
                program_ttl(&env, &contract),
                (INSTANCE_BUMP_AMOUNT, INSTANCE_BUMP_AMOUNT)
            );
        }
    }

    /// Issuing and using a credential buys at most ~30 days: nothing extra on
    /// mainnet, where a new entry gets longer than that. Only a bump, which the
    /// keeper sends, buys the maximum.
    #[test]
    fn test_only_bump_extends_credential_to_maximum() {
        use soroban_sdk::testutils::storage::Persistent;
        for (min_ttl, issued_ttl) in [
            (MAINNET_MIN_PERSISTENT_TTL, MAINNET_MIN_PERSISTENT_TTL - 1),
            (TESTNET_MIN_PERSISTENT_TTL, CREDENTIAL_MIN_TTL),
        ] {
            let (env, contract, _) = deploy_wasm(min_ttl);
            let client = AcrediaCredentialClient::new(&env, &contract);
            let issuer = Address::generate(&env);
            client.authorize_issuer(&issuer);
            let hash = dummy_hash(&env, 1);
            let id = client.issue_credential(&Some(Address::generate(&env)), &issuer, &hash, &None);
            let assert_ttl = |expected: u32| {
                env.as_contract(&contract, || {
                    for key in [DataKey::Credential(id), DataKey::HashIndex(hash.clone())] {
                        assert_eq!(env.storage().persistent().get_ttl(&key), expected);
                    }
                });
            };
            assert_ttl(issued_ttl);
            client.verify_credential(&hash);
            client.get_credential(&id);
            client.is_revoked(&id);
            client.credential_status(&id);
            client.revoke_credential(&id, &issuer);
            assert_ttl(issued_ttl);
            client.bump_credential(&id);
            assert_ttl(MAX_ENTRY_TTL - 1);
        }
    }

    /// A credential used near its end is kept alive without the keeper.
    #[test]
    fn test_use_near_expiry_keeps_credential_alive() {
        use soroban_sdk::testutils::{storage::Persistent, Ledger};
        let (env, contract, _) = deploy_wasm(MAINNET_MIN_PERSISTENT_TTL);
        let client = AcrediaCredentialClient::new(&env, &contract);
        let issuer = Address::generate(&env);
        client.authorize_issuer(&issuer);
        let hash = dummy_hash(&env, 1);
        let id = client.issue_credential(&Some(Address::generate(&env)), &issuer, &hash, &None);
        env.ledger()
            .set_sequence_number(MAINNET_MIN_PERSISTENT_TTL - 100);
        assert!(client.verify_credential(&hash).is_some());
        env.as_contract(&contract, || {
            assert_eq!(
                env.storage().persistent().get_ttl(&DataKey::Credential(id)),
                CREDENTIAL_MIN_TTL
            );
        });
    }

    #[test]
    fn test_upgrade_owner_gated() {
        use soroban_sdk::testutils::Ledger;
        let (env, contract, owner, _, _) = setup();
        let client = AcrediaCredentialClient::new(&env, &contract);

        let wasm_bytes = include_bytes!("../target/wasm32v1-none/release/acredia_stellar.wasm");
        let new_wasm_hash = env
            .deployer()
            .upload_contract_wasm(soroban_sdk::Bytes::from_slice(&env, wasm_bytes));

        client.propose_upgrade(&new_wasm_hash);
        let now = env.ledger().sequence();
        env.ledger()
            .set_sequence_number(now + UPGRADE_TIMELOCK_LEDGERS);
        client.upgrade(&new_wasm_hash);

        let auths = env.auths();
        assert_eq!(auths.len(), 1);
        let (auth_addr, invocation) = &auths[0];
        assert_eq!(auth_addr, &owner);
        assert_eq!(
            invocation.function,
            soroban_sdk::testutils::AuthorizedFunction::Contract((
                contract.clone(),
                soroban_sdk::Symbol::new(&env, "upgrade"),
                (new_wasm_hash,).into_val(&env),
            ))
        );
    }

    #[test]
    fn test_propose_upgrade_emits_event() {
        let (env, contract, _, _, _) = setup();
        let hash = dummy_hash(&env, 94);
        let ready_ledger = env.ledger().sequence() + UPGRADE_TIMELOCK_LEDGERS;
        env.as_contract(&contract, || {
            AcrediaCredential::propose_upgrade(env.clone(), hash.clone()).unwrap();
        });

        assert_eq!(
            last_event(&env),
            UpgradeProposed {
                wasm_hash: hash,
                ready_ledger,
            }
            .to_xdr(&env, &contract)
        );
    }

    #[test]
    fn test_propose_upgrade_records_pending() {
        let (env, contract, _, _, _) = setup();
        let hash = dummy_hash(&env, 95);
        let now = env.ledger().sequence();
        env.as_contract(&contract, || {
            AcrediaCredential::propose_upgrade(env.clone(), hash.clone()).unwrap();
            let pending = AcrediaCredential::get_pending_upgrade(env.clone()).unwrap();
            assert_eq!(pending.wasm_hash, hash);
            assert_eq!(pending.ready_ledger, now + UPGRADE_TIMELOCK_LEDGERS);
        });
    }

    #[test]
    fn test_upgrade_without_proposal_rejected() {
        let (env, contract, _, _, _) = setup();
        env.as_contract(&contract, || {
            let result = AcrediaCredential::upgrade(env.clone(), dummy_hash(&env, 93));
            assert_eq!(result, Err(ContractError::UpgradeNotProposed));
        });
    }

    #[test]
    fn test_upgrade_before_timelock_rejected() {
        let (env, contract, _, _, _) = setup();
        let hash = dummy_hash(&env, 90);
        env.as_contract(&contract, || {
            AcrediaCredential::propose_upgrade(env.clone(), hash.clone()).unwrap();
        });
        env.as_contract(&contract, || {
            let result = AcrediaCredential::upgrade(env.clone(), hash);
            assert_eq!(result, Err(ContractError::UpgradeTimelockActive));
        });
    }

    #[test]
    fn test_upgrade_hash_mismatch_rejected() {
        use soroban_sdk::testutils::Ledger;
        let (env, contract, _, _, _) = setup();
        let proposed = dummy_hash(&env, 91);
        let other = dummy_hash(&env, 92);
        env.as_contract(&contract, || {
            AcrediaCredential::propose_upgrade(env.clone(), proposed).unwrap();
        });
        let now = env.ledger().sequence();
        env.ledger()
            .set_sequence_number(now + UPGRADE_TIMELOCK_LEDGERS);
        env.as_contract(&contract, || {
            let result = AcrediaCredential::upgrade(env.clone(), other);
            assert_eq!(result, Err(ContractError::UpgradeHashMismatch));
        });
    }

    #[test]
    fn test_cancel_upgrade_clears_pending() {
        let (env, contract, _, _, _) = setup();
        let hash = dummy_hash(&env, 96);
        env.as_contract(&contract, || {
            AcrediaCredential::propose_upgrade(env.clone(), hash.clone()).unwrap();
        });
        env.as_contract(&contract, || {
            AcrediaCredential::cancel_upgrade(env.clone()).unwrap();
            assert!(AcrediaCredential::get_pending_upgrade(env.clone()).is_none());
        });
        env.as_contract(&contract, || {
            let result = AcrediaCredential::upgrade(env.clone(), hash);
            assert_eq!(result, Err(ContractError::UpgradeNotProposed));
        });
    }

    #[test]
    fn test_cancel_upgrade_without_proposal_rejected() {
        let (env, contract, _, _, _) = setup();
        env.as_contract(&contract, || {
            let result = AcrediaCredential::cancel_upgrade(env.clone());
            assert_eq!(result, Err(ContractError::UpgradeNotProposed));
        });
    }

    #[test]
    fn test_get_storage_version_and_migrate() {
        let (env, contract, owner, _, _) = setup();
        let client = AcrediaCredentialClient::new(&env, &contract);

        assert_eq!(client.get_storage_version(), 1);

        client.migrate();
        let auths = env.auths();

        assert_eq!(client.get_storage_version(), 2);

        assert_eq!(auths.len(), 1);
        let (auth_addr, invocation) = &auths[0];
        assert_eq!(auth_addr, &owner);
        assert_eq!(
            invocation.function,
            soroban_sdk::testutils::AuthorizedFunction::Contract((
                contract.clone(),
                soroban_sdk::Symbol::new(&env, "migrate"),
                ().into_val(&env),
            ))
        );
    }

    #[test]
    fn test_migrate_only_once() {
        let (env, contract, _, _, _) = setup();
        let client = AcrediaCredentialClient::new(&env, &contract);

        assert_eq!(client.get_storage_version(), 1);
        client.migrate();
        assert_eq!(client.get_storage_version(), 2);

        client.migrate();
        assert_eq!(client.get_storage_version(), 2);
    }

    // ---------------------------------------------------------------------------
    // Pause / circuit-breaker tests
    // ---------------------------------------------------------------------------

    #[test]
    fn test_pause_blocks_issue() {
        let (env, contract, _, issuer, student) = setup();
        env.as_contract(&contract, || {
            AcrediaCredential::pause(env.clone()).unwrap();
            assert!(AcrediaCredential::is_paused(env.clone()));

            let result = AcrediaCredential::issue_credential(
                env.clone(),
                student,
                issuer,
                dummy_hash(&env, 30),
                None,
            );
            assert_eq!(result, Err(ContractError::ContractPaused));
        });
    }

    #[test]
    fn test_pause_blocks_revoke() {
        let (env, contract, _, issuer, student) = setup();
        let token_id = env.as_contract(&contract, || {
            AcrediaCredential::issue_credential(
                env.clone(),
                student,
                issuer.clone(),
                dummy_hash(&env, 31),
                None,
            )
            .unwrap()
        });

        env.as_contract(&contract, || {
            AcrediaCredential::pause(env.clone()).unwrap();
            let result = AcrediaCredential::revoke_credential(env.clone(), token_id, issuer);
            assert_eq!(result, Err(ContractError::ContractPaused));
        });
    }

    #[test]
    fn test_verify_works_while_paused() {
        let (env, contract, _, issuer, student) = setup();
        let hash = dummy_hash(&env, 32);
        env.as_contract(&contract, || {
            AcrediaCredential::issue_credential(env.clone(), student, issuer, hash.clone(), None)
                .unwrap();
            AcrediaCredential::pause(env.clone()).unwrap();
            // verify_credential and get_credential must still work
            let cred = AcrediaCredential::verify_credential(env.clone(), hash.clone());
            assert!(cred.is_some());
            let cred2 = AcrediaCredential::get_credential(env.clone(), cred.unwrap().token_id);
            assert!(cred2.is_ok());
        });
    }

    #[test]
    fn test_unpause_restores_issuance() {
        let (env, contract, _, issuer, student) = setup();
        // pause and unpause must be separate frames; same-frame double owner.require_auth errors
        env.as_contract(&contract, || {
            AcrediaCredential::pause(env.clone()).unwrap();
        });
        env.as_contract(&contract, || {
            assert!(AcrediaCredential::is_paused(env.clone()));
            AcrediaCredential::unpause(env.clone()).unwrap();
            assert!(!AcrediaCredential::is_paused(env.clone()));
            // issue uses issuer auth (different address), so no conflict
            let result = AcrediaCredential::issue_credential(
                env.clone(),
                student,
                issuer,
                dummy_hash(&env, 33),
                None,
            );
            assert!(result.is_ok());
        });
    }

    #[test]
    fn test_pause_event() {
        let (env, contract, owner, _, _) = setup();
        env.as_contract(&contract, || {
            AcrediaCredential::pause(env.clone()).unwrap();
        });
        assert_eq!(
            last_event(&env),
            Paused { by: owner }.to_xdr(&env, &contract)
        );
    }

    #[test]
    fn test_unpause_event() {
        let (env, contract, _, _, _) = setup();
        env.as_contract(&contract, || {
            AcrediaCredential::pause(env.clone()).unwrap();
        });
        env.as_contract(&contract, || {
            AcrediaCredential::unpause(env.clone()).unwrap();
        });
        assert_eq!(last_event(&env), Unpaused {}.to_xdr(&env, &contract));
    }

    // ---------------------------------------------------------------------------
    // What pause does and does not stop (ACREDIA-STELLAR#306)
    //
    // docs/ops/incident-response.md tells responders which lever to pull based
    // on these exact behaviours. If one of these tests has to change, that
    // document's pause matrix must change in the same commit.
    // ---------------------------------------------------------------------------

    #[test]
    fn test_admin_revoke_works_while_paused() {
        // A responder can stop all issuing first, then revoke the fraudulent
        // credentials, without reopening the contract in between.
        let (env, contract, _, issuer, student) = setup();
        let token_id = env.as_contract(&contract, || {
            AcrediaCredential::issue_credential(
                env.clone(),
                student,
                issuer,
                dummy_hash(&env, 40),
                None,
            )
            .unwrap()
        });
        env.as_contract(&contract, || {
            AcrediaCredential::pause(env.clone()).unwrap();
        });
        env.as_contract(&contract, || {
            AcrediaCredential::admin_revoke_credential(env.clone(), token_id).unwrap();
            assert!(AcrediaCredential::is_revoked(env.clone(), token_id));
            assert!(AcrediaCredential::is_paused(env.clone()));
        });
    }

    #[test]
    fn test_deauthorized_issuer_cannot_revoke() {
        let (env, contract, _, issuer, student) = setup();
        let client = AcrediaCredentialClient::new(&env, &contract);
        let token_id = client.issue_credential(&student, &issuer, &dummy_hash(&env, 43), &None);

        client.revoke_issuer(&issuer);
        assert_eq!(
            client.try_revoke_credential(&token_id, &issuer),
            Err(Ok(ContractError::IssuerNotAuthorized))
        );
        assert!(!client.is_revoked(&token_id));

        // Reinstating the issuer gives the right back.
        client.authorize_issuer(&issuer);
        client.revoke_credential(&token_id, &issuer);
        assert!(client.is_revoked(&token_id));
    }

    // Guardian

    /// Runs `call` with exactly one address able to authorize, and only for
    /// `fn_name`.
    fn authorize_only(
        env: &Env,
        contract: &Address,
        signer: &Address,
        fn_name: &'static str,
        args: Vec<soroban_sdk::Val>,
    ) {
        env.mock_auths(&[soroban_sdk::testutils::MockAuth {
            address: signer,
            invoke: &soroban_sdk::testutils::MockAuthInvoke {
                contract,
                fn_name,
                args,
                sub_invokes: &[],
            },
        }]);
    }

    #[test]
    fn test_guardian_can_pause_but_not_unpause() {
        let (env, contract, _, _, _) = setup();
        let client = AcrediaCredentialClient::new(&env, &contract);
        let guardian = Address::generate(&env);
        client.set_guardian(&Some(guardian.clone()));
        assert_eq!(client.get_guardian(), Some(guardian.clone()));

        authorize_only(&env, &contract, &guardian, "guardian_pause", Vec::new(&env));
        client.guardian_pause();
        assert_eq!(
            last_event(&env),
            Paused {
                by: guardian.clone()
            }
            .to_xdr(&env, &contract)
        );
        assert!(client.is_paused());

        authorize_only(&env, &contract, &guardian, "unpause", Vec::new(&env));
        assert!(client.try_unpause().is_err());
        authorize_only(
            &env,
            &contract,
            &guardian,
            "set_guardian",
            (None::<Address>,).into_val(&env),
        );
        assert!(client.try_set_guardian(&None).is_err());
        assert!(client.is_paused());
        assert_eq!(client.get_guardian(), Some(guardian));
    }

    #[test]
    fn test_guardian_pause_requires_the_guardian() {
        let (env, contract, owner, _, _) = setup();
        let client = AcrediaCredentialClient::new(&env, &contract);
        assert_eq!(
            client.try_guardian_pause(),
            Err(Ok(ContractError::NoGuardian))
        );

        client.set_guardian(&Some(Address::generate(&env)));
        authorize_only(&env, &contract, &owner, "guardian_pause", Vec::new(&env));
        assert!(client.try_guardian_pause().is_err());
        assert!(!client.is_paused());
    }

    #[test]
    fn test_removed_guardian_cannot_pause() {
        let (env, contract, _, _, _) = setup();
        let client = AcrediaCredentialClient::new(&env, &contract);
        client.set_guardian(&Some(Address::generate(&env)));
        client.set_guardian(&None);
        assert_eq!(
            last_event(&env),
            GuardianChanged { guardian: None }.to_xdr(&env, &contract)
        );
        assert_eq!(client.get_guardian(), None);
        assert_eq!(
            client.try_guardian_pause(),
            Err(Ok(ContractError::NoGuardian))
        );
    }

    #[test]
    fn test_set_guardian_requires_owner_auth() {
        let (env, contract, _, _, _) = setup();
        let client = AcrediaCredentialClient::new(&env, &contract);

        env.set_auths(&[]);
        assert!(client
            .try_set_guardian(&Some(Address::generate(&env)))
            .is_err());
        assert_eq!(client.get_guardian(), None);
    }

    // Cancelling an ownership transfer

    #[test]
    fn test_cancelled_owner_transfer_cannot_be_accepted() {
        let (env, contract, owner, _, _) = setup();
        let client = AcrediaCredentialClient::new(&env, &contract);
        let new_owner = Address::generate(&env);
        client.transfer_owner(&new_owner);

        client.cancel_owner_transfer();
        assert_eq!(
            last_event(&env),
            OwnerTransferCancelled {
                owner: owner.clone(),
                new_owner
            }
            .to_xdr(&env, &contract)
        );
        assert_eq!(client.get_pending_owner(), None);
        assert_eq!(
            client.try_accept_owner(),
            Err(Ok(ContractError::NoPendingOwner))
        );
        assert_eq!(client.get_owner(), owner);
        assert_eq!(
            client.try_cancel_owner_transfer(),
            Err(Ok(ContractError::NoPendingOwner))
        );
    }

    #[test]
    fn test_cancel_owner_transfer_requires_owner_auth() {
        let (env, contract, _, _, _) = setup();
        let client = AcrediaCredentialClient::new(&env, &contract);
        let new_owner = Address::generate(&env);
        client.transfer_owner(&new_owner);

        env.set_auths(&[]);
        assert!(client.try_cancel_owner_transfer().is_err());
        assert_eq!(client.get_pending_owner(), Some(new_owner));
    }

    #[test]
    fn test_revoke_issuer_works_while_paused() {
        // The targeted lever for a fraudulent issuer is not gated by pause.
        let (env, contract, _, issuer, _) = setup();
        env.as_contract(&contract, || {
            AcrediaCredential::pause(env.clone()).unwrap();
        });
        env.as_contract(&contract, || {
            AcrediaCredential::revoke_issuer(env.clone(), issuer.clone()).unwrap();
            assert!(!AcrediaCredential::is_authorized_issuer(
                env.clone(),
                issuer.clone()
            ));
            assert!(AcrediaCredential::is_paused(env.clone()));
        });
    }

    #[test]
    fn test_pause_does_not_freeze_owner_governance() {
        // Pause is a circuit breaker for issuance, not a lock on the owner key:
        // the owner can still authorize issuers, hand over ownership and
        // propose upgrades. Against a compromised owner key it protects nothing.
        let (env, contract, owner, _, _) = setup();
        let new_issuer = Address::generate(&env);
        let new_owner = Address::generate(&env);
        env.as_contract(&contract, || {
            AcrediaCredential::pause(env.clone()).unwrap();
        });
        env.as_contract(&contract, || {
            AcrediaCredential::authorize_issuer(env.clone(), new_issuer.clone()).unwrap();
            assert!(AcrediaCredential::is_authorized_issuer(
                env.clone(),
                new_issuer.clone()
            ));
        });
        env.as_contract(&contract, || {
            AcrediaCredential::propose_upgrade(env.clone(), dummy_hash(&env, 41)).unwrap();
            assert!(AcrediaCredential::get_pending_upgrade(env.clone()).is_some());
        });
        env.as_contract(&contract, || {
            AcrediaCredential::transfer_owner(env.clone(), new_owner.clone()).unwrap();
            assert_eq!(
                AcrediaCredential::get_pending_owner(env.clone()),
                Some(new_owner)
            );
            assert_eq!(AcrediaCredential::get_owner(env.clone()), owner);
        });
    }

    #[test]
    fn test_keeper_and_reads_work_while_paused() {
        // A long pause must not let credentials expire: the TTL keeper's
        // bump_credential and every verification read keep working.
        let (env, contract, _, issuer, student) = setup();
        let hash = dummy_hash(&env, 42);
        let token_id = env.as_contract(&contract, || {
            AcrediaCredential::issue_credential(
                env.clone(),
                student,
                issuer.clone(),
                hash.clone(),
                None,
            )
            .unwrap()
        });
        env.as_contract(&contract, || {
            AcrediaCredential::pause(env.clone()).unwrap();
        });
        env.as_contract(&contract, || {
            assert_eq!(
                AcrediaCredential::bump_credential(env.clone(), token_id),
                Ok(())
            );
            assert!(AcrediaCredential::verify_credential(env.clone(), hash).is_some());
            assert!(!AcrediaCredential::is_revoked(env.clone(), token_id));
            assert_eq!(AcrediaCredential::total_credentials(env.clone()), 1);
            assert!(AcrediaCredential::is_authorized_issuer(env.clone(), issuer));
        });
    }

    #[test]
    fn test_is_paused_default_false() {
        let (env, contract, _, _, _) = setup();
        env.as_contract(&contract, || {
            assert!(!AcrediaCredential::is_paused(env.clone()));
        });
    }

    // ---------------------------------------------------------------------------
    // Event coverage: initialize / upgrade / migrate
    // ---------------------------------------------------------------------------

    #[test]
    fn test_upgrade_event() {
        use soroban_sdk::testutils::Ledger;
        let (env, contract, _, _, _) = setup();
        let client = AcrediaCredentialClient::new(&env, &contract);
        let wasm_bytes = include_bytes!("../target/wasm32v1-none/release/acredia_stellar.wasm");
        let new_wasm_hash = env
            .deployer()
            .upload_contract_wasm(soroban_sdk::Bytes::from_slice(&env, wasm_bytes));

        client.propose_upgrade(&new_wasm_hash);
        let now = env.ledger().sequence();
        env.ledger()
            .set_sequence_number(now + UPGRADE_TIMELOCK_LEDGERS);
        client.upgrade(&new_wasm_hash);

        assert_eq!(
            last_event(&env),
            Upgraded {
                wasm_hash: new_wasm_hash
            }
            .to_xdr(&env, &contract)
        );
    }

    #[test]
    fn test_migrate_event() {
        let (env, contract, _, _, _) = setup();
        let client = AcrediaCredentialClient::new(&env, &contract);

        client.migrate();

        assert_eq!(
            last_event(&env),
            Migrated {
                from_version: 1,
                to_version: 2,
            }
            .to_xdr(&env, &contract)
        );
    }

    // ---------------------------------------------------------------------------
    // Owner-only entrypoint gating
    //
    // `setup()` uses mock_all_auths(), which mocks every require_auth() as
    // succeeding regardless of who is "calling" — so it cannot, by itself,
    // prove a privileged entrypoint is actually gated. Each test below
    // disables mocking via `env.set_auths(&[])` immediately before invoking
    // the privileged call, so the underlying owner.require_auth() /
    // pending_owner.require_auth() must be satisfied for real. With no
    // authorization supplied, the call must fail, and contract state must be
    // left unchanged.
    // ---------------------------------------------------------------------------

    #[test]
    fn test_transfer_owner_requires_owner_auth() {
        let (env, contract, owner, _, _) = setup();
        let client = AcrediaCredentialClient::new(&env, &contract);
        let new_owner = Address::generate(&env);

        env.set_auths(&[]);
        assert!(client.try_transfer_owner(&new_owner).is_err());

        env.mock_all_auths();
        assert_eq!(client.get_owner(), owner);
        assert!(client.get_pending_owner().is_none());
    }

    #[test]
    fn test_accept_owner_requires_pending_owner_auth() {
        let (env, contract, owner, _, _) = setup();
        let client = AcrediaCredentialClient::new(&env, &contract);
        let new_owner = Address::generate(&env);
        client.transfer_owner(&new_owner);

        env.set_auths(&[]);
        assert!(client.try_accept_owner().is_err());

        env.mock_all_auths();
        assert_eq!(client.get_owner(), owner);
    }

    #[test]
    fn test_authorize_issuer_requires_owner_auth() {
        let (env, contract, _, _, _) = setup();
        let client = AcrediaCredentialClient::new(&env, &contract);
        let rogue_issuer = Address::generate(&env);

        env.set_auths(&[]);
        assert!(client.try_authorize_issuer(&rogue_issuer).is_err());

        env.mock_all_auths();
        assert!(!client.is_authorized_issuer(&rogue_issuer));
    }

    #[test]
    fn test_revoke_issuer_requires_owner_auth() {
        let (env, contract, _, issuer, _) = setup();
        let client = AcrediaCredentialClient::new(&env, &contract);

        env.set_auths(&[]);
        assert!(client.try_revoke_issuer(&issuer).is_err());

        env.mock_all_auths();
        assert!(client.is_authorized_issuer(&issuer));
    }

    #[test]
    fn test_pause_requires_owner_auth() {
        let (env, contract, _, _, _) = setup();
        let client = AcrediaCredentialClient::new(&env, &contract);

        env.set_auths(&[]);
        assert!(client.try_pause().is_err());

        env.mock_all_auths();
        assert!(!client.is_paused());
    }

    #[test]
    fn test_unpause_requires_owner_auth() {
        let (env, contract, _, _, _) = setup();
        let client = AcrediaCredentialClient::new(&env, &contract);
        client.pause();

        env.set_auths(&[]);
        assert!(client.try_unpause().is_err());

        env.mock_all_auths();
        assert!(client.is_paused());
    }

    #[test]
    fn test_upgrade_requires_owner_auth() {
        let (env, contract, _, _, _) = setup();
        let client = AcrediaCredentialClient::new(&env, &contract);
        let wasm_bytes = include_bytes!("../target/wasm32v1-none/release/acredia_stellar.wasm");
        let new_wasm_hash = env
            .deployer()
            .upload_contract_wasm(soroban_sdk::Bytes::from_slice(&env, wasm_bytes));

        env.set_auths(&[]);
        assert!(client.try_upgrade(&new_wasm_hash).is_err());
    }

    #[test]
    fn test_migrate_requires_owner_auth() {
        let (env, contract, _, _, _) = setup();
        let client = AcrediaCredentialClient::new(&env, &contract);

        env.set_auths(&[]);
        assert!(client.try_migrate().is_err());

        env.mock_all_auths();
        assert_eq!(client.get_storage_version(), 1);
    }

    // -----------------------------------------------------------------------
    // Constructor (review §3.8i, SECURITY_AUDIT F-1)
    // -----------------------------------------------------------------------

    #[test]
    fn test_constructor_sets_owner_and_emits_initialized() {
        let env = Env::default();
        let owner = Address::generate(&env);
        let contract = env.register(AcrediaCredential, (owner.clone(),));

        assert_eq!(
            last_event(&env),
            Initialized {
                owner: owner.clone()
            }
            .to_xdr(&env, &contract)
        );
        let client = AcrediaCredentialClient::new(&env, &contract);
        assert_eq!(client.get_owner(), owner);
        assert_eq!(client.get_pending_owner(), None);
        assert_eq!(client.total_credentials(), 0);
    }

    #[test]
    fn test_first_token_id_is_one() {
        let (env, contract, _, issuer, student) = setup();
        let token_id = env.as_contract(&contract, || {
            AcrediaCredential::issue_credential(
                env.clone(),
                student,
                issuer,
                dummy_hash(&env, 1),
                None,
            )
            .unwrap()
        });
        assert_eq!(token_id, 1);
    }

    // -----------------------------------------------------------------------
    // Idempotent issuer administration
    // -----------------------------------------------------------------------

    #[test]
    fn test_authorize_issuer_twice_succeeds_and_emits_once() {
        let (env, contract, _, issuer, _) = setup();
        // setup() already authorized `issuer`.
        env.as_contract(&contract, || {
            AcrediaCredential::authorize_issuer(env.clone(), issuer.clone()).unwrap();
        });
        assert!(env.events().all().events().is_empty());
        assert!(env.as_contract(&contract, || {
            AcrediaCredential::is_authorized_issuer(env.clone(), issuer)
        }));
    }

    // -----------------------------------------------------------------------
    // Expiry (review §3.8, credential expiry)
    // -----------------------------------------------------------------------

    const NOW: u64 = 1_000_000;

    fn setup_at_now() -> (Env, Address, Address, Address, Option<Address>) {
        use soroban_sdk::testutils::Ledger;
        let fixture = setup();
        fixture.0.ledger().set_timestamp(NOW);
        fixture
    }

    #[test]
    fn test_issue_with_future_expiry_stores_and_emits_it() {
        let (env, contract, _, issuer, student) = setup_at_now();
        let hash = dummy_hash(&env, 60);
        let expires_at = Some(NOW + 3_600);

        let token_id = env.as_contract(&contract, || {
            AcrediaCredential::issue_credential(
                env.clone(),
                student.clone(),
                issuer.clone(),
                hash.clone(),
                expires_at,
            )
            .unwrap()
        });

        assert_eq!(
            last_event(&env),
            CredentialIssued {
                token_id,
                student,
                issuer: issuer.clone(),
                issued_by: issuer.clone(),
                credential_hash: hash,
                expires_at,
            }
            .to_xdr(&env, &contract)
        );
        let stored = env.as_contract(&contract, || {
            AcrediaCredential::get_credential(env.clone(), token_id).unwrap()
        });
        assert_eq!(stored.expires_at, expires_at);
    }

    #[test]
    fn test_issue_rejects_expiry_that_is_not_in_the_future() {
        let (env, contract, _, issuer, student) = setup_at_now();
        for (seed, expires_at) in [(61u8, NOW - 1), (62u8, NOW)] {
            let result = env.as_contract(&contract, || {
                AcrediaCredential::issue_credential(
                    env.clone(),
                    student.clone(),
                    issuer.clone(),
                    dummy_hash(&env, seed),
                    Some(expires_at),
                )
            });
            assert_eq!(result, Err(ContractError::InvalidExpiry));
        }
        assert_eq!(
            env.as_contract(&contract, || AcrediaCredential::total_credentials(
                env.clone()
            )),
            0
        );
    }

    #[test]
    fn test_batch_row_with_past_expiry_fails_alone() {
        let (env, contract, _, issuer, student) = setup_at_now();
        let results = env.as_contract(&contract, || {
            let mut bad = dummy_batch_input(&env, 64, &student);
            bad.expires_at = Some(NOW - 1);
            let mut good = dummy_batch_input(&env, 65, &student);
            good.expires_at = Some(NOW + 1);
            let items = soroban_sdk::vec![&env, dummy_batch_input(&env, 63, &student), bad, good];
            AcrediaCredential::batch_issue_credential(env.clone(), issuer.clone(), items).unwrap()
        });

        assert!(results.get(0).unwrap().success);
        let failed = results.get(1).unwrap();
        assert!(!failed.success);
        assert_eq!(failed.error_code, ContractError::InvalidExpiry as u32);
        assert!(results.get(2).unwrap().success);
    }

    // -----------------------------------------------------------------------
    // credential_status
    // -----------------------------------------------------------------------

    fn status(env: &Env, contract: &Address, token_id: u64) -> CredentialStatus {
        env.as_contract(contract, || {
            AcrediaCredential::credential_status(env.clone(), token_id)
        })
    }

    fn issue_expiring(
        env: &Env,
        contract: &Address,
        issuer: &Address,
        student: &Option<Address>,
        seed: u8,
        expires_at: Option<u64>,
    ) -> u64 {
        env.as_contract(contract, || {
            AcrediaCredential::issue_credential(
                env.clone(),
                student.clone(),
                issuer.clone(),
                dummy_hash(env, seed),
                expires_at,
            )
            .unwrap()
        })
    }

    #[test]
    fn test_credential_status_valid_and_not_found() {
        let (env, contract, _, issuer, student) = setup_at_now();
        let token_id = issue_expiring(&env, &contract, &issuer, &student, 70, None);
        assert_eq!(status(&env, &contract, token_id), CredentialStatus::Valid);
        assert_eq!(status(&env, &contract, 999), CredentialStatus::NotFound);
    }

    #[test]
    fn test_credential_status_expires_exactly_at_expires_at() {
        use soroban_sdk::testutils::Ledger;
        let (env, contract, _, issuer, student) = setup_at_now();
        let token_id = issue_expiring(&env, &contract, &issuer, &student, 71, Some(NOW + 10));

        env.ledger().set_timestamp(NOW + 9);
        assert_eq!(status(&env, &contract, token_id), CredentialStatus::Valid);
        env.ledger().set_timestamp(NOW + 10);
        assert_eq!(status(&env, &contract, token_id), CredentialStatus::Expired);
    }

    #[test]
    fn test_credential_status_revoked() {
        let (env, contract, _, issuer, student) = setup_at_now();
        let token_id = issue_expiring(&env, &contract, &issuer, &student, 72, None);
        env.as_contract(&contract, || {
            AcrediaCredential::revoke_credential(env.clone(), token_id, issuer.clone()).unwrap();
        });
        assert_eq!(status(&env, &contract, token_id), CredentialStatus::Revoked);
    }

    #[test]
    fn test_credential_status_revoked_wins_over_expired() {
        use soroban_sdk::testutils::Ledger;
        let (env, contract, _, issuer, student) = setup_at_now();
        let token_id = issue_expiring(&env, &contract, &issuer, &student, 73, Some(NOW + 10));
        env.as_contract(&contract, || {
            AcrediaCredential::revoke_credential(env.clone(), token_id, issuer.clone()).unwrap();
        });
        env.ledger().set_timestamp(NOW + 100);
        assert_eq!(status(&env, &contract, token_id), CredentialStatus::Revoked);
    }
}

// ---------------------------------------------------------------------------
// Property / invariant tests for issuance & revocation.
//
// Rather than a handful of fixed scenarios, this generates randomized
// sequences of issue/revoke operations (proptest shrinks any failing case to
// a minimal reproduction) and checks that core invariants hold after every
// step and at the end of the run:
//   - token ids are assigned sequentially starting at 1
//   - a hash can back at most one credential, ever
//   - only the recorded issuer of a credential can revoke it
//   - revocation is monotonic (never un-revoked) and idempotent-safe
//     (a second revoke always fails with AlreadyRevoked)
//   - total_credentials always equals the number of successful issuances
//   - every issued credential remains retrievable by id and by hash, with
//     state matching the model built alongside the contract calls
// ---------------------------------------------------------------------------
#[cfg(test)]
mod proptest_invariants {
    extern crate std;

    use super::*;
    use proptest::prelude::*;
    use soroban_sdk::testutils::Address as _;

    fn seed_hash(env: &Env, seed: u8) -> BytesN<32> {
        BytesN::from_array(env, &[seed; 32])
    }

    #[derive(Debug, Clone)]
    enum Op {
        Issue {
            issuer_idx: u8,
            student_idx: u8,
            hash_seed: u8,
        },
        Revoke {
            by_idx: u8,
            token_pick: u8,
        },
    }

    fn op_strategy() -> impl Strategy<Value = Op> {
        prop_oneof![
            (0u8..3, 0u8..3, 0u8..5).prop_map(|(issuer_idx, student_idx, hash_seed)| {
                Op::Issue {
                    issuer_idx,
                    student_idx,
                    hash_seed,
                }
            }),
            (0u8..4, 0u8..8).prop_map(|(by_idx, token_pick)| Op::Revoke { by_idx, token_pick }),
        ]
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(48))]

        #[test]
        fn invariant_issuance_and_revocation_hold(ops in prop::collection::vec(op_strategy(), 1..25)) {
            // Skip the on-drop test-snapshot JSON dump: with randomized
            // cases there is no single meaningful scenario worth freezing to
            // disk the way the named scenario tests in `mod tests` are.
            let env = Env::new_with_config(soroban_sdk::testutils::EnvTestConfig {
                capture_snapshot_at_drop: false,
            });
            env.mock_all_auths();
            let owner = Address::generate(&env);
            let contract = env.register(AcrediaCredential, (owner.clone(),));
            let issuers: std::vec::Vec<Address> = (0..3).map(|_| Address::generate(&env)).collect();
            // A 4th, never-authorized address used by `Revoke { by_idx: 3, .. }`
            // to exercise the "not the recorded issuer" rejection path.
            let rogue = Address::generate(&env);
            // The last one has no wallet.
            let students: std::vec::Vec<Option<Address>> = std::vec![
                Some(Address::generate(&env)),
                Some(Address::generate(&env)),
                None,
            ];

            for issuer in issuers.iter() {
                env.as_contract(&contract, || {
                    AcrediaCredential::authorize_issuer(env.clone(), issuer.clone()).unwrap();
                });
            }

            // Parallel model: token_id -> (hash, issuer, revoked).
            let mut issued: std::vec::Vec<(u64, BytesN<32>, Address, bool)> = std::vec::Vec::new();
            let mut used_seeds: std::collections::HashSet<u8> = std::collections::HashSet::new();
            let mut success_count: u64 = 0;

            for op in ops {
                match op {
                    Op::Issue { issuer_idx, student_idx, hash_seed } => {
                        let issuer = issuers[issuer_idx as usize % issuers.len()].clone();
                        let student = students[student_idx as usize % students.len()].clone();
                        let hash = seed_hash(&env, hash_seed);
                        let hash_reused = used_seeds.contains(&hash_seed);

                        let result = env.as_contract(&contract, || {
                            AcrediaCredential::issue_credential(
                                env.clone(),
                                student,
                                issuer.clone(),
                                hash.clone(),
                                None,
                            )
                        });

                        if hash_reused {
                            prop_assert_eq!(result, Err(ContractError::CredentialAlreadyExists));
                        } else {
                            let token_id = result.expect("fresh hash must issue successfully");
                            prop_assert_eq!(
                                token_id,
                                success_count + 1,
                                "token ids must be assigned sequentially starting at 1"
                            );
                            issued.push((token_id, hash, issuer, false));
                            used_seeds.insert(hash_seed);
                            success_count += 1;
                        }
                    }
                    Op::Revoke { by_idx, token_pick } => {
                        if issued.is_empty() {
                            continue;
                        }
                        let idx = token_pick as usize % issued.len();
                        let (token_id, _hash, true_issuer, already_revoked) = issued[idx].clone();
                        let caller = if (by_idx as usize) < issuers.len() {
                            issuers[by_idx as usize].clone()
                        } else {
                            rogue.clone()
                        };

                        let result = env.as_contract(&contract, || {
                            AcrediaCredential::revoke_credential(env.clone(), token_id, caller.clone())
                        });

                        // Mirrors revoke_credential's own precedence: issuer
                        // identity is checked before the revoked flag.
                        if caller != true_issuer {
                            prop_assert_eq!(result, Err(ContractError::UnauthorizedRevoker));
                        } else if already_revoked {
                            prop_assert_eq!(result, Err(ContractError::AlreadyRevoked));
                        } else {
                            prop_assert!(result.is_ok());
                            issued[idx].3 = true;
                        }

                        let is_rev = env.as_contract(&contract, || {
                            AcrediaCredential::is_revoked(env.clone(), token_id)
                        });
                        prop_assert_eq!(is_rev, issued[idx].3, "revocation must be monotonic");
                    }
                }
            }

            let total = env.as_contract(&contract, || AcrediaCredential::total_credentials(env.clone()));
            prop_assert_eq!(total, success_count, "total_credentials must equal successful issuances");

            for (token_id, hash, issuer, revoked) in issued.iter() {
                let cred = env
                    .as_contract(&contract, || AcrediaCredential::get_credential(env.clone(), *token_id))
                    .expect("every issued credential must remain retrievable by id");
                prop_assert_eq!(&cred.issuer, issuer);
                prop_assert_eq!(cred.revoked, *revoked);

                let verified = env
                    .as_contract(&contract, || {
                        AcrediaCredential::verify_credential(env.clone(), hash.clone())
                    })
                    .expect("every issued credential must remain retrievable by hash");
                prop_assert_eq!(verified.token_id, *token_id);
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Staff wallets (operators), ADR 0015
// ---------------------------------------------------------------------------
#[cfg(test)]
mod operator_tests {
    extern crate std;

    use super::*;
    use proptest::prelude::*;
    use soroban_sdk::testutils::{
        storage::Persistent as _, Address as _, EnvTestConfig, Events, Ledger as _, MockAuth,
        MockAuthInvoke,
    };
    use soroban_sdk::{vec, Event, IntoVal, Val};

    struct World {
        env: Env,
        contract: Address,
        issuer: Address,
        staff: Address,
    }

    impl World {
        /// One authorized issuer with one staff wallet.
        fn new() -> Self {
            let env = Env::default();
            env.mock_all_auths();
            let owner = Address::generate(&env);
            let contract = env.register(AcrediaCredential, (owner,));
            let issuer = Address::generate(&env);
            let staff = Address::generate(&env);
            let world = World {
                env,
                contract,
                issuer,
                staff,
            };
            world.client().authorize_issuer(&world.issuer);
            world.client().add_operator(&world.issuer, &world.staff);
            world
        }

        fn client(&self) -> AcrediaCredentialClient<'_> {
            AcrediaCredentialClient::new(&self.env, &self.contract)
        }

        fn hash(&self, seed: u8) -> BytesN<32> {
            BytesN::from_array(&self.env, &[seed; 32])
        }

        fn row(&self, seed: u8) -> BatchCredentialInput {
            BatchCredentialInput {
                student: None,
                credential_hash: self.hash(seed),
                expires_at: None,
            }
        }

        fn issue_as(&self, signer: &Address, seed: u8) -> u64 {
            self.client()
                .operator_issue(signer, &None, &self.issuer, &self.hash(seed), &None)
        }

        /// From here on, only `signer` has signed, and only this exact call.
        fn only(&self, signer: &Address, fn_name: &'static str, args: Vec<Val>) {
            self.env.mock_auths(&[MockAuth {
                address: signer,
                invoke: &MockAuthInvoke {
                    contract: &self.contract,
                    fn_name,
                    args,
                    sub_invokes: &[],
                },
            }]);
        }

        fn last_event(&self) -> soroban_sdk::xdr::ContractEvent {
            self.env.events().all().events().last().unwrap().clone()
        }

        fn event_count(&self) -> usize {
            self.env.events().all().events().len()
        }
    }

    // Issuing

    #[test]
    fn staff_issues_with_only_its_own_signature() {
        let w = World::new();
        let student = Some(Address::generate(&w.env));
        let (none, hash): (Option<u64>, _) = (None, w.hash(1));
        w.only(
            &w.staff,
            "operator_issue",
            (&w.staff, &student, &w.issuer, &hash, none).into_val(&w.env),
        );

        let token_id = w
            .client()
            .operator_issue(&w.staff, &student, &w.issuer, &hash, &None);

        assert_eq!(
            w.last_event(),
            CredentialIssued {
                token_id,
                student: student.clone(),
                issuer: w.issuer.clone(),
                issued_by: w.staff.clone(),
                credential_hash: hash.clone(),
                expires_at: None,
            }
            .to_xdr(&w.env, &w.contract)
        );
        let credential = w.client().verify_credential(&hash).unwrap();
        assert_eq!(credential.issuer, w.issuer);
        assert_eq!(credential.issued_by, w.staff);
        assert_eq!(credential.student, student);
    }

    #[test]
    fn issuing_in_the_name_of_staff_needs_the_staff_signature() {
        let w = World::new();
        let (student, none, hash): (Option<Address>, Option<u64>, _) = (None, None, w.hash(1));
        // The issuer signed, but the call names the staff wallet.
        w.only(
            &w.issuer,
            "operator_issue",
            (&w.staff, &student, &w.issuer, &hash, none).into_val(&w.env),
        );
        assert!(w
            .client()
            .try_operator_issue(&w.staff, &student, &w.issuer, &hash, &None)
            .is_err());
        assert_eq!(w.client().total_credentials(), 0);
    }

    #[test]
    fn staff_signature_cannot_be_used_for_the_issuer_functions() {
        let w = World::new();
        let (student, none, hash): (Option<Address>, Option<u64>, _) = (None, None, w.hash(1));
        w.only(
            &w.staff,
            "issue_credential",
            (&student, &w.issuer, &hash, none).into_val(&w.env),
        );
        assert!(w
            .client()
            .try_issue_credential(&student, &w.issuer, &hash, &None)
            .is_err());
        assert_eq!(w.client().total_credentials(), 0);
    }

    #[test]
    fn a_wallet_that_is_not_staff_cannot_issue() {
        let w = World::new();
        let stranger = Address::generate(&w.env);
        assert_eq!(
            w.client()
                .try_operator_issue(&stranger, &None, &w.issuer, &w.hash(1), &None),
            Err(Ok(ContractError::NotOperator))
        );
        assert_eq!(
            w.client()
                .try_operator_batch_issue(&stranger, &w.issuer, &vec![&w.env, w.row(1)]),
            Err(Ok(ContractError::NotOperator))
        );
        assert_eq!(w.client().total_credentials(), 0);
    }

    #[test]
    fn staff_of_one_issuer_cannot_issue_or_revoke_for_another() {
        let w = World::new();
        let other = Address::generate(&w.env);
        w.client().authorize_issuer(&other);
        assert_eq!(
            w.client()
                .try_operator_issue(&w.staff, &None, &other, &w.hash(1), &None),
            Err(Ok(ContractError::NotOperator))
        );

        // Being authorized as an issuer does not make a wallet staff elsewhere.
        assert_eq!(
            w.client()
                .try_operator_issue(&other, &None, &w.issuer, &w.hash(1), &None),
            Err(Ok(ContractError::NotOperator))
        );

        let theirs = w
            .client()
            .issue_credential(&None, &other, &w.hash(2), &None);
        assert_eq!(
            w.client().try_operator_revoke(&w.staff, &theirs, &other),
            Err(Ok(ContractError::NotOperator))
        );
        // Claiming their credential belongs to the staff wallet's own issuer.
        assert_eq!(
            w.client().try_operator_revoke(&w.staff, &theirs, &w.issuer),
            Err(Ok(ContractError::UnauthorizedRevoker))
        );
    }

    #[test]
    fn one_person_can_be_staff_of_two_issuers() {
        let w = World::new();
        let other = Address::generate(&w.env);
        w.client().authorize_issuer(&other);
        w.client().add_operator(&other, &w.staff);

        let ours = w.issue_as(&w.staff, 1);
        let theirs = w
            .client()
            .operator_issue(&w.staff, &None, &other, &w.hash(2), &None);
        assert_eq!(w.client().get_credential(&ours).issuer, w.issuer);
        assert_eq!(w.client().get_credential(&theirs).issuer, other);

        // Leaving one does not touch the other.
        w.client().remove_operator(&w.issuer, &w.staff);
        w.client()
            .operator_issue(&w.staff, &None, &other, &w.hash(3), &None);
    }

    #[test]
    fn the_issuer_can_name_itself_in_the_staff_functions() {
        let w = World::new();
        let token_id = w.issue_as(&w.issuer, 1);
        assert_eq!(w.client().get_credential(&token_id).issued_by, w.issuer);
        w.client().operator_revoke(&w.issuer, &token_id, &w.issuer);
        assert!(w.client().is_revoked(&token_id));
    }

    #[test]
    fn staff_batch_keeps_the_same_rules_and_records_the_signer() {
        let w = World::new();
        w.client()
            .issue_credential(&None, &w.issuer, &w.hash(1), &None);
        let rows = vec![&w.env, w.row(1), w.row(2), w.row(2), w.row(3)];
        w.only(
            &w.staff,
            "operator_batch_issue",
            (&w.staff, &w.issuer, &rows).into_val(&w.env),
        );

        let results = w.client().operator_batch_issue(&w.staff, &w.issuer, &rows);

        assert_eq!(
            w.last_event(),
            BatchIssued {
                issuer: w.issuer.clone(),
                issued_by: w.staff.clone(),
                requested: 4,
                issued: 2,
            }
            .to_xdr(&w.env, &w.contract)
        );
        let ok: std::vec::Vec<bool> = results.iter().map(|row| row.success).collect();
        assert_eq!(ok, [false, true, false, true]);
        for row in results.iter().filter(|row| row.success) {
            let credential = w.client().get_credential(&row.token_id);
            assert_eq!(credential.issued_by, w.staff);
            assert_eq!(credential.issuer, w.issuer);
        }

        w.env.mock_all_auths();
        assert_eq!(
            w.client()
                .try_operator_batch_issue(&w.staff, &w.issuer, &Vec::new(&w.env)),
            Err(Ok(ContractError::EmptyBatch))
        );
        let mut too_many = Vec::new(&w.env);
        for seed in 0..=MAX_BATCH_SIZE {
            too_many.push_back(w.row(100 + seed as u8));
        }
        assert_eq!(
            w.client()
                .try_operator_batch_issue(&w.staff, &w.issuer, &too_many),
            Err(Ok(ContractError::BatchTooLarge))
        );
    }

    #[test]
    fn a_full_batch_by_staff_with_a_full_staff_list_fits_the_limits() {
        let w = World::new();
        let mut last = w.staff.clone();
        for _ in 1..MAX_OPERATORS {
            last = Address::generate(&w.env);
            w.client().add_operator(&w.issuer, &last);
        }
        let mut rows = Vec::new(&w.env);
        for seed in 0..MAX_BATCH_SIZE {
            rows.push_back(w.row(seed as u8));
        }
        let results = w.client().operator_batch_issue(&last, &w.issuer, &rows);
        assert!(results.iter().all(|row| row.success));
    }

    #[test]
    fn staff_issue_keeps_expiry_and_duplicate_rules() {
        let w = World::new();
        w.env.ledger().set_timestamp(1_000);
        assert_eq!(
            w.client()
                .try_operator_issue(&w.staff, &None, &w.issuer, &w.hash(1), &Some(1_000)),
            Err(Ok(ContractError::InvalidExpiry))
        );
        w.issue_as(&w.staff, 1);
        assert_eq!(
            w.client()
                .try_operator_issue(&w.staff, &None, &w.issuer, &w.hash(1), &None),
            Err(Ok(ContractError::CredentialAlreadyExists))
        );
    }

    // Losing the right

    #[test]
    fn removed_staff_stop_at_once_and_their_credentials_stay_valid() {
        let w = World::new();
        let token_id = w.issue_as(&w.staff, 1);
        w.client().remove_operator(&w.issuer, &w.staff);

        assert_eq!(
            w.client()
                .try_operator_issue(&w.staff, &None, &w.issuer, &w.hash(2), &None),
            Err(Ok(ContractError::NotOperator))
        );
        assert_eq!(
            w.client()
                .try_operator_revoke(&w.staff, &token_id, &w.issuer),
            Err(Ok(ContractError::NotOperator))
        );
        assert_eq!(
            w.client().credential_status(&token_id),
            CredentialStatus::Valid
        );
        assert_eq!(w.client().get_credential(&token_id).issued_by, w.staff);

        // The issuer can still undo it.
        w.client().revoke_credential(&token_id, &w.issuer);
        assert!(w.client().is_revoked(&token_id));
    }

    #[test]
    fn staff_stop_when_their_issuer_loses_its_authorization() {
        let w = World::new();
        let token_id = w.issue_as(&w.staff, 1);
        w.client().revoke_issuer(&w.issuer);

        assert_eq!(
            w.client()
                .try_operator_issue(&w.staff, &None, &w.issuer, &w.hash(2), &None),
            Err(Ok(ContractError::IssuerNotAuthorized))
        );
        assert_eq!(
            w.client()
                .try_operator_revoke(&w.staff, &token_id, &w.issuer),
            Err(Ok(ContractError::IssuerNotAuthorized))
        );
        assert!(w.client().get_operators(&w.issuer).is_empty());

        // Authorizing the same wallet again does not bring its staff back.
        w.client().authorize_issuer(&w.issuer);
        assert_eq!(
            w.client()
                .try_operator_issue(&w.staff, &None, &w.issuer, &w.hash(2), &None),
            Err(Ok(ContractError::NotOperator))
        );
    }

    #[test]
    fn pause_stops_staff_but_staff_can_still_be_removed() {
        let w = World::new();
        let token_id = w.issue_as(&w.staff, 1);
        w.client().pause();

        let paused = Err(Ok(ContractError::ContractPaused));
        assert_eq!(
            w.client()
                .try_operator_issue(&w.staff, &None, &w.issuer, &w.hash(2), &None),
            paused
        );
        assert_eq!(
            w.client()
                .try_operator_batch_issue(&w.staff, &w.issuer, &vec![&w.env, w.row(2)]),
            Err(Ok(ContractError::ContractPaused))
        );
        assert_eq!(
            w.client()
                .try_operator_revoke(&w.staff, &token_id, &w.issuer),
            Err(Ok(ContractError::ContractPaused))
        );
        assert_eq!(
            w.client()
                .try_add_operator(&w.issuer, &Address::generate(&w.env)),
            Err(Ok(ContractError::ContractPaused))
        );
        w.client().remove_operator(&w.issuer, &w.staff);
        assert!(w.client().get_operators(&w.issuer).is_empty());
    }

    // Revoking

    #[test]
    fn staff_revoke_only_what_they_issued() {
        let w = World::new();
        let colleague = Address::generate(&w.env);
        w.client().add_operator(&w.issuer, &colleague);
        let by_staff = w.issue_as(&w.staff, 1);
        let by_colleague = w.issue_as(&colleague, 2);
        let by_issuer = w
            .client()
            .issue_credential(&None, &w.issuer, &w.hash(3), &None);

        for token_id in [by_colleague, by_issuer] {
            assert_eq!(
                w.client()
                    .try_operator_revoke(&w.staff, &token_id, &w.issuer),
                Err(Ok(ContractError::UnauthorizedRevoker))
            );
            assert!(!w.client().is_revoked(&token_id));
        }

        w.only(
            &w.staff,
            "operator_revoke",
            (&w.staff, by_staff, &w.issuer).into_val(&w.env),
        );
        w.client().operator_revoke(&w.staff, &by_staff, &w.issuer);
        assert_eq!(
            w.last_event(),
            CredentialRevoked {
                token_id: by_staff,
                issuer: w.issuer.clone(),
                revoked_by: w.staff.clone(),
            }
            .to_xdr(&w.env, &w.contract)
        );

        w.env.mock_all_auths();
        assert_eq!(
            w.client()
                .try_operator_revoke(&w.staff, &by_staff, &w.issuer),
            Err(Ok(ContractError::AlreadyRevoked))
        );
        assert_eq!(
            w.client().try_operator_revoke(&w.staff, &99, &w.issuer),
            Err(Ok(ContractError::CredentialNotFound))
        );
        // The issuer's own wallet can revoke anything of its own.
        w.client().revoke_credential(&by_colleague, &w.issuer);
        assert!(w.client().is_revoked(&by_colleague));
    }

    #[test]
    fn revoking_as_staff_needs_the_staff_signature() {
        let w = World::new();
        let token_id = w.issue_as(&w.staff, 1);
        let stranger = Address::generate(&w.env);
        w.only(
            &stranger,
            "operator_revoke",
            (&w.staff, token_id, &w.issuer).into_val(&w.env),
        );
        assert!(w
            .client()
            .try_operator_revoke(&w.staff, &token_id, &w.issuer)
            .is_err());
        assert!(!w.client().is_revoked(&token_id));
    }

    // Managing the list

    #[test]
    fn only_the_issuer_manages_its_staff() {
        let w = World::new();
        let newcomer = Address::generate(&w.env);
        let args: Vec<Val> = (&w.issuer, &newcomer).into_val(&w.env);
        w.only(&w.staff, "add_operator", args.clone());
        assert!(w.client().try_add_operator(&w.issuer, &newcomer).is_err());
        w.only(&newcomer, "add_operator", args.clone());
        assert!(w.client().try_add_operator(&w.issuer, &newcomer).is_err());

        let remove: Vec<Val> = (&w.issuer, &w.staff).into_val(&w.env);
        w.only(&w.staff, "remove_operator", remove.clone());
        assert!(w.client().try_remove_operator(&w.issuer, &w.staff).is_err());
        assert_eq!(
            w.client().get_operators(&w.issuer),
            vec![&w.env, w.staff.clone()]
        );

        w.only(&w.issuer, "add_operator", args);
        w.client().add_operator(&w.issuer, &newcomer);
        w.only(&w.issuer, "remove_operator", remove);
        w.client().remove_operator(&w.issuer, &w.staff);
        assert_eq!(w.client().get_operators(&w.issuer), vec![&w.env, newcomer]);
    }

    #[test]
    fn staff_cannot_change_the_issuer_profile() {
        let w = World::new();
        let text = String::from_str(&w.env, "x");
        w.only(
            &w.staff,
            "set_issuer_profile",
            (&w.issuer, &text, &text).into_val(&w.env),
        );
        assert!(w
            .client()
            .try_set_issuer_profile(&w.issuer, &text, &text)
            .is_err());
        w.env.mock_all_auths();
        assert_eq!(
            w.client().try_set_issuer_profile(&w.staff, &text, &text),
            Err(Ok(ContractError::IssuerNotAuthorized))
        );
        assert!(!w.client().is_authorized_issuer(&w.staff));
    }

    #[test]
    fn an_unauthorized_issuer_and_the_issuer_itself_cannot_be_used() {
        let w = World::new();
        let nobody = Address::generate(&w.env);
        assert_eq!(
            w.client().try_add_operator(&nobody, &w.staff),
            Err(Ok(ContractError::IssuerNotAuthorized))
        );
        assert_eq!(
            w.client().try_add_operator(&w.issuer, &w.issuer),
            Err(Ok(ContractError::InvalidOperator))
        );
    }

    #[test]
    fn adding_and_removing_are_idempotent_and_emit_once() {
        let w = World::new();
        let newcomer = Address::generate(&w.env);
        w.client().add_operator(&w.issuer, &newcomer);
        assert_eq!(
            w.last_event(),
            OperatorAdded {
                issuer: w.issuer.clone(),
                operator: newcomer.clone(),
            }
            .to_xdr(&w.env, &w.contract)
        );
        w.client().add_operator(&w.issuer, &newcomer);
        assert_eq!(w.event_count(), 0);
        assert_eq!(w.client().get_operators(&w.issuer).len(), 2);

        w.client().remove_operator(&w.issuer, &newcomer);
        assert_eq!(
            w.last_event(),
            OperatorRemoved {
                issuer: w.issuer.clone(),
                operator: newcomer.clone(),
            }
            .to_xdr(&w.env, &w.contract)
        );
        w.client().remove_operator(&w.issuer, &newcomer);
        assert_eq!(w.event_count(), 0);
        assert_eq!(w.client().get_operators(&w.issuer).len(), 1);
    }

    #[test]
    fn the_staff_list_is_capped_and_a_removal_frees_a_place() {
        let w = World::new();
        for _ in 1..MAX_OPERATORS {
            w.client()
                .add_operator(&w.issuer, &Address::generate(&w.env));
        }
        let extra = Address::generate(&w.env);
        assert_eq!(
            w.client().try_add_operator(&w.issuer, &extra),
            Err(Ok(ContractError::TooManyOperators))
        );
        // Adding someone already there still succeeds on a full list.
        w.client().add_operator(&w.issuer, &w.staff);
        w.client().remove_operator(&w.issuer, &w.staff);
        w.client().add_operator(&w.issuer, &extra);
        assert_eq!(w.client().get_operators(&w.issuer).len(), MAX_OPERATORS);
    }

    #[test]
    fn using_a_staff_wallet_keeps_the_list_alive() {
        // Both networks' limit (see the TTL notes at the top of this file).
        const FULL: u32 = 3_110_400 - 1;
        let w = World::new();
        w.env.ledger().set_max_entry_ttl(FULL);
        let issuer = Address::generate(&w.env);
        let key = DataKey::Operators(issuer.clone());
        let ttl = || {
            w.env
                .as_contract(&w.contract, || w.env.storage().persistent().get_ttl(&key))
        };
        let pass = |ledgers: u32| {
            let now = w.env.ledger().sequence();
            w.env.ledger().set_sequence_number(now + ledgers);
        };
        w.client().authorize_issuer(&issuer);
        w.client().add_operator(&issuer, &w.staff);
        assert_eq!(ttl(), FULL);

        pass(1_000);
        assert_eq!(ttl(), FULL - 1_000);
        w.client()
            .operator_issue(&w.staff, &None, &issuer, &w.hash(1), &None);
        assert_eq!(ttl(), FULL);

        pass(1_000);
        w.client().operator_revoke(&w.staff, &1, &issuer);
        assert_eq!(ttl(), FULL);
    }

    // Random sequences against a simple model

    #[derive(Debug, Clone)]
    enum Op {
        Add(usize, usize),
        Remove(usize, usize),
        Issue(usize, usize),
        Revoke(usize, usize, usize),
        Deauthorize(usize),
        Authorize(usize),
    }

    fn op() -> impl Strategy<Value = Op> {
        // Wallets 0 and 1 are issuers, 2 to 4 are people. Any of them may sign.
        prop_oneof![
            3 => (0usize..2, 0usize..5).prop_map(|(i, w)| Op::Add(i, w)),
            2 => (0usize..2, 0usize..5).prop_map(|(i, w)| Op::Remove(i, w)),
            5 => (0usize..2, 0usize..5).prop_map(|(i, w)| Op::Issue(i, w)),
            4 => (0usize..2, 0usize..5, 0usize..12).prop_map(|(i, w, t)| Op::Revoke(i, w, t)),
            1 => (0usize..2).prop_map(Op::Deauthorize),
            1 => (0usize..2).prop_map(Op::Authorize),
        ]
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(64))]

        #[test]
        fn rights_always_match_the_model(ops in prop::collection::vec(op(), 1..40)) {
            let env = Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false });
            env.mock_all_auths();
            let contract = env.register(AcrediaCredential, (Address::generate(&env),));
            let client = AcrediaCredentialClient::new(&env, &contract);
            let wallets: std::vec::Vec<Address> = (0..5).map(|_| Address::generate(&env)).collect();
            client.authorize_issuer(&wallets[0]);
            client.authorize_issuer(&wallets[1]);

            let mut authorized = [true, true];
            let mut staff: [std::vec::Vec<usize>; 2] = [std::vec![], std::vec![]];
            // (issuer, signer, revoked), in token order.
            let mut issued: std::vec::Vec<(usize, usize, bool)> = std::vec![];

            for op in ops {
                match op {
                    Op::Add(i, w) => {
                        let expected = if !authorized[i] {
                            Err(Ok(ContractError::IssuerNotAuthorized))
                        } else if i == w {
                            Err(Ok(ContractError::InvalidOperator))
                        } else {
                            if !staff[i].contains(&w) { staff[i].push(w); }
                            Ok(Ok(()))
                        };
                        prop_assert_eq!(client.try_add_operator(&wallets[i], &wallets[w]), expected);
                    }
                    Op::Remove(i, w) => {
                        client.remove_operator(&wallets[i], &wallets[w]);
                        staff[i].retain(|x| *x != w);
                    }
                    Op::Issue(i, w) => {
                        let mut seed = [0u8; 32];
                        seed[0] = issued.len() as u8 + 1;
                        let result = client.try_operator_issue(
                            &wallets[w], &None, &wallets[i], &BytesN::from_array(&env, &seed), &None,
                        );
                        if !authorized[i] {
                            prop_assert_eq!(result, Err(Ok(ContractError::IssuerNotAuthorized)));
                        } else if w != i && !staff[i].contains(&w) {
                            prop_assert_eq!(result, Err(Ok(ContractError::NotOperator)));
                        } else {
                            issued.push((i, w, false));
                            prop_assert_eq!(result, Ok(Ok(issued.len() as u64)));
                        }
                    }
                    Op::Revoke(i, w, pick) => {
                        if issued.is_empty() { continue; }
                        let index = pick % issued.len();
                        let (owner, signer, revoked) = issued[index];
                        let expected = if owner != i {
                            Err(Ok(ContractError::UnauthorizedRevoker))
                        } else if !authorized[i] {
                            Err(Ok(ContractError::IssuerNotAuthorized))
                        } else if w != i && !staff[i].contains(&w) {
                            Err(Ok(ContractError::NotOperator))
                        } else if w != i && signer != w {
                            Err(Ok(ContractError::UnauthorizedRevoker))
                        } else if revoked {
                            Err(Ok(ContractError::AlreadyRevoked))
                        } else {
                            issued[index].2 = true;
                            Ok(Ok(()))
                        };
                        prop_assert_eq!(
                            client.try_operator_revoke(&wallets[w], &(index as u64 + 1), &wallets[i]),
                            expected
                        );
                    }
                    Op::Deauthorize(i) => {
                        client.revoke_issuer(&wallets[i]);
                        authorized[i] = false;
                        staff[i].clear();
                    }
                    Op::Authorize(i) => {
                        client.authorize_issuer(&wallets[i]);
                        authorized[i] = true;
                    }
                }
                for i in 0..2 {
                    let on_chain: std::vec::Vec<Address> =
                        client.get_operators(&wallets[i]).iter().collect();
                    let expected: std::vec::Vec<Address> =
                        staff[i].iter().map(|w| wallets[*w].clone()).collect();
                    prop_assert_eq!(on_chain, expected);
                }
            }

            prop_assert_eq!(client.total_credentials(), issued.len() as u64);
            for (index, (issuer, signer, revoked)) in issued.iter().enumerate() {
                let credential = client.get_credential(&(index as u64 + 1));
                prop_assert_eq!(&credential.issuer, &wallets[*issuer]);
                prop_assert_eq!(&credential.issued_by, &wallets[*signer]);
                prop_assert_eq!(credential.revoked, *revoked);
            }
        }
    }
}
