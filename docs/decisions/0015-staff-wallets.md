# 0015 — A wallet for each member of staff

**Status:** Accepted. The contract part is built; the app part follows.
**Date:** 2026-12-31

## Context

The contract knew one wallet per institution. If several people issue, they must
share its secret key. Then:

- nobody can tell from the blockchain who issued a credential;
- when someone leaves, the institution has to move to a new wallet, because the
  person who left still knows the key;
- one stolen laptop gives away everything the institution can do.

[NIST SP 800-57](https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-57pt1r5.pdf)
says a private signing key should stay with its owner, and that actions should be
traceable to one person or system.

## Decision

An institution keeps one **main wallet**, the one the contract owner authorizes. It
can add up to 20 **staff wallets** (the contract calls them operators).

| | Main wallet | Staff wallet |
|---|---|---|
| Issue, one or many | Yes | Yes, in the institution's name |
| Revoke | Anything the institution issued | Only what this wallet issued |
| Add and remove staff wallets | Yes | No |
| Change the public profile | Yes | No |

- Each credential records both: `issuer` is the institution, `issued_by` is the
  wallet that signed. `credential_revoked` has `revoked_by`.
- Removing a staff wallet stops it at once, and works while the contract is paused.
  What it issued stays valid.
- When the owner withdraws an institution's authorization, its staff wallets are
  removed too. If it is authorized again, it starts with none.
- The staff functions are new (`operator_issue`, `operator_batch_issue`,
  `operator_revoke`). The existing ones are unchanged, so an institution with one
  person works as before.

This is the usual shape for such rights: a role that an administrator grants and
withdraws, as in [OpenZeppelin's access control for Stellar](https://docs.openzeppelin.com/stellar-contracts/access/access-control).

## Options considered

- **Several signers on one Stellar account.** Needs no contract change. Rejected: a
  signer that can call the contract
  [can also make payments](https://developers.stellar.org/docs/learn/fundamentals/transactions/signatures-multisig)
  from the account, and the contract sees only the account, not who signed.
- **A smart account for each institution**, with [rules for each signer](https://docs.openzeppelin.com/stellar-contracts/accounts/smart-account).
  More flexible, but every institution would have to move from an ordinary wallet to
  a contract. It stays possible later: `issuer` can already be a contract address.
- **Keep the names of signers only in our database.** Rejected: the shared key
  remains, and the record would rest on trusting Acredia.

## Consequences

- **It needs a new deployment.** `Credential` has a new field, so this code cannot
  read credentials stored by the older contract. It must not be installed there with
  `upgrade`. The planned launch is a new deployment anyway.
- A staff wallet's address is on the blockchain permanently, next to what it issued.
  It is personal data about an employee, and staff must be told before they link one.
- Each staff wallet needs a little XLM for its own fees.
- A stolen staff wallet can issue false credentials until the main wallet removes it.
  It cannot remove others, revoke their credentials or lock the institution out.
- A stolen main wallet is as serious as before.
- Issuing uses more of the network's limit for events: a full batch of 20 now takes
  48% of it instead of 39%.
