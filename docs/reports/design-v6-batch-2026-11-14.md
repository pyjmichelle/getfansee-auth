# November design integration — first implementation batch

Date: 2026-11-14. Repository: `pyjmichelle/getfansee-auth`. Integration branch: `chore/recovery-assessment`, working directory `/workspace/getfansee-recovery`.

## Source recovery and authority

The user-provided design handoff was extracted separately, compared with the repository and imported without replacing existing files. All seven manifest entries match their SHA256 and byte counts; the merged HTML equals the two original fragments byte-for-byte. Original files, README and manifest remain under `docs/design/` and are excluded from automatic formatting solely to preserve their original hashes.

Read: README_CODEX.md, the complete November 5 PRD, DESIGN_V6_REFERENCE.md, FIELD_AND_ROUTE_MAPPING.md and the merged HTML. The HTML and PRD are recovered original material. The two supplementary references and PRD proposals are not approval of financial, verification or service policies. Legacy DESIGN.md and design-system rules now explicitly defer to the recovered sources for migrated pages.

The application commits reported in the earlier handoff, uncommitted work and migrations 059–069 remain unavailable. Current migrations stop at 058. Profile/KYC/Discover changes in this batch are newly implemented against the recovered checkout, not merges of the missing original commits.

## Changes

- Governance: automatic CI checker, canonical dispatch and mirror validation, missing-definition detection, 13 behavior tests, duplicate-name/model/bootstrap/test-path checks; correct source authority and explicit recovered-money boundary.
- Toolchain: pnpm 10.28.2, Node >=22.13, matching CI setup, no automatic dependency reinstall on script invocation. Supabase SSR 0.12.0 and supabase-js 2.108.2 are exact pins with updated lockfile. Approved lifecycle scripts are limited to reviewed esbuild and sharp; other dependency scripts are not blanket-approved.
- Build: locally host the two legacy fonts from official google/fonts, including SIL OFL licenses and source hashes. Legacy appearance is retained; v6 uses system fonts. No node_modules patch or webpack alias workaround.
- Profile API: shared Zod schema; malformed JSON/type/length/unsafe URL rejection, field whitelist, nullable clearing compatibility and authenticated ownership. General API does not gain category editing.
- Profile persistence/UI: require an actual returned user row before reporting save success. HTTP errors, invalid acknowledgements, zero-row/RLS/database failures do not produce success feedback. Avatar autosave retains the original image on failure and can be retried; concurrent avatar/save interactions are guarded.
- KYC: NODE_ENV or VERCEL_ENV production overrides E2E/Playwright flags for paid posts; existing nine-state model is retained.
- Payments: production test flags cannot enable money movement or suppress paired-flag startup checks. This does not restore the missing funded/earned separation.
- Discover: scoped neutral v6 styling, system fonts, white capsule controls, existing real API/category/tag/sort/preferences, current-result search, clear, abort/stale-response protection and recovery states. No invented prices, ratings, VIP, Peeks or balances.
- Economic contract: versioned Peeks v0 draft and ledger recovery-gap report. The recovered 051–058 wallet still mixes funded and earned available balance; it is not approved for Peeks/real-funds release.

Key implementation commits before this report:

| Commit           | Scope                                                   |
| ---------------- | ------------------------------------------------------- |
| aa1cd92          | Original design handoff preservation                    |
| 6e8290f          | Governance CI and behavior tests                        |
| 74a80f8          | Profile schema/API and KYC boundary rebuild             |
| 0dd2d44          | Supabase pins, toolchain and local fonts                |
| ca0a2c5          | Production payments boundary                            |
| 054a595, 6e99502 | Discover implementation and accessible link/error fixes |
| 3e8ae1c          | Profile persistence and save feedback                   |
| 3202f84          | Peeks draft and ledger gaps                             |

## Actual validation

| Check                                         | Result              | Evidence / limit                                                                                             |
| --------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------ |
| Handoff manifest and HTML concatenation       | PASS                | Seven original file hashes; original bytes retained                                                          |
| Governance checker                            | PASS                | Zero findings                                                                                                |
| Governance behavior tests                     | PASS                | 13 tests                                                                                                     |
| Supabase module imports                       | PASS                | createClient/createBrowserClient/createServerClient resolve                                                  |
| Frozen dependency install                     | PASS                | pnpm 10.28.2; pinned lockfile                                                                                |
| Unit suite                                    | PASS                | 202 tests; 14 integration tests skipped by existing configuration, not counted as passed                     |
| pnpm check-all                                | PASS                | TypeScript, lint, format and all three security scripts; warning threshold not raised                        |
| pnpm build                                    | PASS                | Production build, using non-secret localhost Supabase placeholders; not hosted-service verification          |
| Discover browser regression                   | PASS                | 5/5 on Playwright 1.57.0 official Chromium build 1200 and running production build                           |
| Source design browser inspection              | PASS for inspection | 35 screens rendered/captured and viewed in seven contact sheets; six principal panels opened/captured/viewed |
| Real Auth/RLS/persistence/payment integration | BLOCKED             | No dedicated isolated database, test identities or payment resources provided                                |
| Full application QA/E2E                       | NOT RUN             | Requires isolated resources; browser fixtures do not establish real API/data acceptance                      |
| GitHub-hosted CI                              | NOT RUN             | No push/remote workflow execution                                                                            |

Discover regressions cover current-result search/clear, actual filter query parameters, failed-request retry, stale responses, preference persistence, keyboard use and widths 320/375/390/430/768/1440. Directory responses in those UI tests are explicit fixtures, not real-service evidence. First browser attempt had two failures; accessible link names and named error targeting were fixed without deleting tests or weakening assertions, then all five passed.

Browser inspection confirmed that many source screens are light wireframes, not complete dark high-fidelity pages. F5/C7/C18/C19 captions are misplaced, and C14/C15 appear out of order. Device shells, status bars, low-contrast text, fake success scripts, example balances/ratings, ten-year access claims and unapproved policies are not copied into production behavior.

Local evidence is under `output/verification/batch-2026-11-14/` and `output/playwright/design-source-root/`. Evidence directories are ignored runtime artifacts, not production source. The six inspected panels are access, content unlock, message unlock, tip, private notes and content picker; no simulated purchase confirmation was used as business validation.

## Remaining scope and release blockers

This is a validated first implementation batch, not completion of all 35 designs. Discover is a scoped migration retaining current data capabilities, not a claim of full pixel equivalence or implementation of favorites/pricing offers absent from its API. Other existing pages still require migration against the page/field contract. Chat, paid messages, bundles, custom services, mass messaging, missions and reward economics require complete vertical implementations and independent acceptance.

Before any money release, recover or deliberately reimplement and validate the funded/earned ledger separation against an isolated schema, freeze approved economic rules and prove reconciliation, refunds and withdrawal safety. Do not deploy the recovered legacy wallet as if migration 065 had been restored. Versioned Peeks rules, networks, exchange rates and reward amounts remain unapproved drafts.

Independent QA, UI and security acceptance must use the same complete integration SHA after documentation integration. Findings return to developers; auditors do not modify product code. Their final results are recorded separately against that SHA. No production migration, real payment, credential change, push, merge or deployment was performed.
