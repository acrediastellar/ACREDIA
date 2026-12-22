# What deploying the contract costs

**Measured:** 2026-12-22, from both networks' live settings, transaction
simulations and real testnet transactions.

| | Before | Now |
|---|---|---|
| Mainnet: upload | 56.15 XLM | **30.18 XLM** |
| Mainnet: create the contract | ~28 XLM (estimated) | under 1 XLM (estimated) |
| Mainnet: keep the program alive | ~171 XLM/year | **~92 XLM/year** |
| Testnet: upload + create | 8,003 + 248,260 XLM (quoted) | **4,849 XLM** (paid) |
| Testnet: issue one credential | 589 XLM (impossible, see below) | **73 XLM** (paid) |

Mainnet figures are quotes: nothing has been deployed there. Re-quote on the
day; rent changes with the network's size.

## Why testnet costs so much

Stellar charges rent by size and time. The rate depends on how much contract
data the whole network holds compared with a target:

| | Data held | Target | Rent rate (per KB, network units) |
|---|---|---|---|
| Mainnet | 1.66 GB | 3 GB | 1,000 (the minimum) |
| Testnet | 7.16 GB | 7 GB | ~3,100,000 |

Above the target the rate climbs very steeply, so testnet rent is about 3,000
times mainnet's. Testnet XLM is free, and no code change removes this. If
mainnet ever passed its target the same would happen there, so watch that
figure: at 1.66 of 3 GB there is ample room today.

## What was wrong in our code

1. **Every call bought ~180 days of storage for the whole program.** The TTL
   threshold was above any value a TTL can reach, so the check never skipped.
   The constructor did it too, which is where the 248,260 XLM came from. Rent is
   billed on the program's size in memory (~340 KB), not its file size (46 KB).
2. **Issuing bought ~180 days for each credential.** With testnet's rate that
   exceeded 2^32 stroops (~429 XLM), the most one transaction can pay.
3. **The WASM was never optimized.** `make build` called a command the installed
   Stellar CLI does not support.

## What changed

- The contract no longer extends itself on ordinary calls. It extends only in
  its last 3 days, by days, as a safety net.
- The [TTL keeper](../ops/ttl-keeper-runbook.md) pays the program's rent: about
  7.5 XLM a month on mainnet, refusing anything above a cap.
- New credentials start with the network's minimum life (~120 days on mainnet,
  extended to ~30 on testnet). The keeper extends each within 90 days.
- `contracts/scripts/build-wasm.sh` builds and optimizes with a pinned tool.
  **Always deploy its output**; a plain `cargo build` costs more.

The keeper is therefore required on mainnet, not optional: without it an unused
contract is archived after about 120 days. Archived data is not lost; it can be
restored for a fee.

On testnet the keeper cannot afford these renewals and reports `too_expensive`.
Expect to redeploy there, or restore, after a week without use.
