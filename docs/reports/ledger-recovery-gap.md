# Ledger recovery gap — static code review

Date: 2026-11-14. Source baseline: `74a80f80bc439fd2ad593060e1c5052b4312eebe`. Scope: repository read only. No credentials were read; no database, provider, production system or payment was accessed. This is not a deployed-schema audit or monetary acceptance result.

## Recovered evidence

The supplied [design handoff README](../design/handoff-2026-11-06/README_CODEX.md) states that the package contains design originals and supplementary references, not old worktree application commits or uncommitted code. The actual `migrations/` tree ends at 058; its relevant files are 051, 052, 053, 054, 055, 056 and 058. There is no file 057 in this sequence either; a missing numeric filename alone does not establish a missing applied database migration. No deployed migration history was queried.

[FIELD_AND_ROUTE_MAPPING.md](../design/FIELD_AND_ROUTE_MAPPING.md) describes an earlier 065 split and later migrations as historical guidance. Migrations 059–069, including 065, are absent from this checkout. Their contents, dependencies and deployment status remain unknown. No contents were reconstructed from a SHA or summary, and no new schema was applied.

## Verified local USD architecture

| Source                                                                                          | Code evidence                                                                                                                                                   | Consequence for redesign                                                                          |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| [051_payment_ledger.sql](../../migrations/051_payment_ledger.sql)                               | `payment_orders`, `consumption_orders`, `creator_ledger`, row-lock deposit credit, consumption split constraint                                                 | Integer cents and USD financial snapshots must remain intact                                      |
| [052_settlement_and_reconciliation.sql](../../migrations/052_settlement_and_reconciliation.sql) | Pending maturity adds to `wallet_accounts.available_balance_cents`; reversal credits fan wallet and can reduce creator available below zero                     | Refund/debt handling must be preserved and redesigned explicitly, not hidden by a currency label  |
| [053_spend_wallet_on_subscription.sql](../../migrations/053_spend_wallet_on_subscription.sql)   | Subscription debit/earnings and entitlement commit together                                                                                                     | New access periods must preserve atomic rights and payments                                       |
| [055_lock_paywall_write_access.sql](../../migrations/055_lock_paywall_write_access.sql)         | Direct fan writes to paid entitlement tables removed                                                                                                            | New UI must not reintroduce browser-side entitlement grants                                       |
| [056_creator_payouts.sql](../../migrations/056_creator_payouts.sql)                             | Withdrawal locks and debits the same wallet available column, adds negative creator-ledger payout row, records request; administrative paid/rejected transition | Existing available wallet is not proven earned-only; do not expose a Peeks withdrawal based on it |
| [058_payout_rpc_hardening.sql](../../migrations/058_payout_rpc_hardening.sql)                   | Positive-only mock credit and explicit revoked PUBLIC/anon/authenticated payout/deposit helper execution                                                        | Preserve grants and service-only monetary operations in any rebuild                               |
| [lib/payram.ts](../../lib/payram.ts)                                                            | USDC/BASE, USD 20/50/100 tiers, terminal credit states                                                                                                          | Design USDC/TRC20, USD 10 packs or bonus conversion cannot be assumed supported                   |
| [lib/constants/fees.ts](../../lib/constants/fees.ts)                                            | 2000 bps standard fee, 0% window, USD 20 withdrawal minimum                                                                                                     | Design USD 0.08/Peek and 500-Peek threshold are separate pending rules                            |
| [lib/wallet-spend.ts](../../lib/wallet-spend.ts)                                                | 7-day earning hold, 30-day subscription, server-resolved fee and database RPCs                                                                                  | Historical snapshots and actual pending/available distinctions must survive                       |
| [lib/payouts.ts](../../lib/payouts.ts), [lib/settlement.ts](../../lib/settlement.ts)            | USD-cent wrappers; payout rails `payram_crypto`/`paxum`; settlement and reconciliation RPC wrappers                                                             | Code presence does not prove provider configuration, transfers or production data                 |

## Blocking gaps

1. **Funded and earned remain mixed in this recovered code.** Deposit credit writes available balance; creator earning maturity writes the same column; withdrawal reads that column. A Creator role does not establish that every cent in its wallet is earned. The legacy role-partitioned reconciliation report cannot by itself prove correct classification of a user who both funds and earns. The unavailable 065 cannot be presumed to have fixed this checkout.
2. **No confirmed Peeks account/lot model.** No inspected migration implements approved funded/promotional/service-held/earned/payout-held unit separation or the design's conversion/bonus policies. Cosmetic conversion would manufacture rights and distort reporting.
3. **Provider and status mismatch.** Current withdrawal states are requested/paid/rejected/cancelled and operational off-platform payment recording; the PRD's submitting/processing/unknown-provider handling and 2FA/address-change policies require explicit design and implementation evidence.
4. **Economic policy unresolved.** Purchase/creator conversion, fees, subsidy budget, reward funding, refunds, reserves, regional/provider capability and retention remain pending. See the [v0 economic contract](../design/peeks-economy-contract-v0.md).
5. **Production test override requires separate review.** At the reviewed baseline, [lib/payments-live.ts](../../lib/payments-live.ts) `isTestPaymentsOverride()` accepts E2E/PLAYWRIGHT/public-test flags without production precedence. This is distinct from the rebuilt createPost KYC boundary. It must be checked by the security/development owners; this documentation does not modify it.

The mixed-balance observation is a code-level risk and release blocker for the new economic model, not a claim that a real customer exploit or deployed data loss has occurred.

## Recovery and reconstruction checklist

- Obtain the prior Git objects/patches for 059–069 and their migration contents if preserved; compare dependencies and grants before selecting any integration path.
- Obtain authorized read-only deployed migration history separately; do not infer deployment from local files or handoff prose.
- If original code cannot be recovered, identify a newly rebuilt migration lineage, preserving original history and avoiding numbering collisions. New migration authoring remains a separate implementation task.
- Produce per-account funded/earned provenance from original orders, receipts, consumption, refunds, settlement and payouts; investigate unmatched balances rather than assigning by role.
- Rehearse mixed Fan/Creator accounts, old refunds/debt, pending withdrawals, duplicate provider events and all reconciliation identities in an isolated database.
- Freeze the economic contract before converting money, verify same-SHA independent QA/security, and obtain separate production-operation authorization before migration or funds movement.

## Verification results

- PASS: static inspection of the listed repository files and existence/absence of local migration filenames.
- PASS: no monetary code, migrations, configuration, environment files or production resources changed by this documentation task.
- NOT RUN: database queries, RLS execution, migration/backfill, live/sandbox provider calls, reconciliation against data, balance conversion and real money tests.
- BLOCKED: Peeks money implementation/release until missing history is resolved or explicitly rebuilt, policy decisions approved, account separation implemented and isolated acceptance evidence exists.
