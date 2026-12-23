# GetFanSee — active project instructions

For the non-payment MVP, use the [current execution plan](docs/planning/mvp-execution-2026-12-14.md) and [GitHub-sourced roles and skills](docs/agents/upstream-2026-12-14/README.md). Use project roles from [.codex/agents](.codex/agents/) and only the four project skills gfs-delivery, gfs-data-boundaries, gfs-ui-review and gfs-acceptance under [.agents/skills](.agents/skills/). Read the relevant skill before dispatch. If the host cannot expose these roles directly, pass the reviewed role instructions to fresh independent contexts.

Writers declare disjoint file ownership and use separate worktrees and branches. Serialize shared files and migrations. Never copy environment files, sessions or customer data. Verify hooks in each checkout. No production changes, real payments, main branch merge or deployment. Independent QA, UI and security reviewers inspect the same full SHA without editing product code.

Before implementation and each review, consult the [review standards](docs/design/review-standards.md). Record applicable rule IDs and observed outcomes with evidence for each candidate. Developers maintain the standards and regression tests for new findings. Independent reviewers report gaps without editing the repository.

# Historical Cursor catalog and dated evidence

The following legacy catalog is retained for compatibility and history only. Its dispatch rules, tool setup instructions, skill list, migration counts and status claims do not govern the current MVP. Use the plan and role manifest above.

## Agent Dispatch Table

| Problem Domain                         | Canonical `name:` (use this)         | File                                           | Docs Mirror                                    |
| -------------------------------------- | ------------------------------------ | ---------------------------------------------- | ---------------------------------------------- |
| UI / routes / hydration / UX           | `chief-frontend-architect`           | `.cursor/agents/chief-frontend.md`             | `docs/agents/02-chief-frontend.md`             |
| API / DB / Supabase / RLS / backend    | `chief-backend-platform-architect`   | `.cursor/agents/chief-backend-platform.md`     | `docs/agents/03-chief-backend-platform.md`     |
| Tests / CI / Playwright / QA gate      | `chief-quality-officer`              | `.cursor/agents/chief-quality.md`              | `docs/agents/04-chief-quality.md`              |
| CI / env / ports / infra / reliability | `chief-reliability-architect`        | `.cursor/agents/chief-reliability.md`          | `docs/agents/05-chief-reliability.md`          |
| Payments / wallet / Stripe / billing   | `chief-payments-risk-officer`        | `.cursor/agents/chief-payments-risk.md`        | `docs/agents/06-chief-payments-risk.md`        |
| Product / MVP scope / roadmap          | `chief-product-architect`            | `.cursor/agents/chief-product.md`              | `docs/agents/01-chief-product.md`              |
| Metrics / experiments / analytics      | `chief-data-experimentation-officer` | `.cursor/agents/chief-data-experimentation.md` | `docs/agents/08-chief-data-experimentation.md` |
| Legal / compliance / KYC / DMCA        | `chief-legal-compliance-advisor`     | `.cursor/agents/chief-legal-compliance.md`     | `docs/agents/09-chief-legal-compliance.md`     |
| Security / auth / RLS / threats        | `chief-security-architect`           | `.cursor/agents/chief-security.md`             | `docs/agents/10-chief-security.md`             |
| Content moderation / abuse / safety    | `chief-trust-safety-officer`         | `.cursor/agents/chief-trust-safety.md`         | `docs/agents/07-chief-trust-safety.md`         |
| AI / automation / kill switch          | `chief-ai-automation-architect`      | `.cursor/agents/chief-ai-automation.md`        | `docs/agents/11-chief-ai-automation.md`        |
| Per-file security review (sub-agent)   | `security-reviewer`                  | `.cursor/agents/security-reviewer.md`          | `docs/agents/12-security-reviewer.md`          |

> The `name:` value in frontmatter is the canonical identifier. Short names like `chief-frontend`
> (without `-architect`) are **deprecated** — they appeared in older rules and should be updated
> to the full canonical name.

---

## Project Context (2026-07-26)

Historical context below is superseded by the recovery and M1 updates at the end of this file. Current source includes recovered 059–069 and a separately reviewed timestamped permission patch; source inventory does not prove production deployment.

**Stack**: Next.js 16 + React 19 + Supabase + Stripe + NowPayments (crypto) + Didit KYC + Playwright + Vitest

**Active business domains**:

- Auth (`app/auth/*`, `lib/server/auth-server.ts`)
- Content / Feed (`app/home/`, `app/posts/`, `app/tags/[tag]/`)
- Creator Discovery — NEW (`app/creators/`, `app/api/creators/directory/`)
- Creator Studio (`app/creator/studio/`, incl. `links/` — NEW)
- Ambassador / Referral Program (`app/creator/studio/ambassador/`, `app/api/referral/*`, `app/r/[code]/`)
- Wallet / Payments (`app/me/wallet/`, `app/api/wallet/`, **PayRam — the MVP rail**: `lib/payram.ts`, `app/api/payments/payram/*`, `app/api/webhooks/payram/`; ledger + settlement in `migrations/051`/`052`, `lib/settlement.ts`, `/api/cron/settlement`, `/api/admin/refunds`. Creator withdrawals: `lib/payouts.ts`, `migrations/056`, `/api/creator/payout-methods`, `/api/creator/withdrawals`, `/api/admin/withdrawals`. Funding and spend share `lib/payments-live.ts` (`arePaymentsLive`). Stripe fiat is disabled by default (`STRIPE_FIAT_ENABLED`); NowPayments remains as the earlier crypto path — see payments-risk agent)
- KYC (`lib/kyc/kyc-service.ts`, `app/api/kyc/`)
- Legal pages (`app/2257/`, `app/privacy/`, `app/dmca/`, `app/about/`, `app/acceptable-use/`, `app/beta-terms/`, `app/creator-rules/`)
- Admin (`app/admin/*`, incl. `creator-links/` — NEW)

**Known systemic UI defect (2026-07-26 third-pass audit, not yet fixed)**: tab/segment switching causes layout jump on both PC and mobile via a 5-layer root cause chain (missing `scrollbar-gutter`, panel unmount/remount, skeleton height mismatch, active/inactive border+font-weight asymmetry, `transition-all` perceived jank) — see `.cursor/plans/ui根治三次审查修订_*.plan.md` and `chief-frontend-architect` agent notes before touching any tab-like control.

**Latest migration**: `058_payout_rpc_hardening.sql` (`050` age assurance, `051` payment ledger, `052` settlement + reversal + reconciliation, `053` atomic subscription purchase — debit and `subscriptions` row in one transaction, `054` one-time browser-bound claim for the age gate cookie, `055` drops the fan-facing INSERT/UPDATE/DELETE policies on `subscriptions`/`purchases`/`post_unlocks` so paid content can no longer be self-granted with the browser anon key — writes go through SECURITY DEFINER RPCs / the service-role admin client, `056` adds creator payout methods + withdrawal requests + `request_withdrawal`/`decide_withdrawal`, and keeps `creator_ledger` payout rows in `available` so identity #3 still balances, `058` rejects non-positive `increment_wallet_available` and `REVOKE`s payout RPCs from `anon`/`authenticated`)

**Compliance layer (2026-08)**: server-enforced age assurance and geo routing live in `lib/compliance/` (`jurisdictions.ts` defines the four access tiers, `assurance-token.ts` the HMAC cookie checked in `middleware.ts`), backed by `migrations/050_age_assurance.sql`. Blocked: OFAC-sanctioned countries, countries where adult content is illegal, and Tennessee. Payments are US-only at launch. The vendor callback (`/api/age-assurance/callback`) issues the gate cookie only against the one-time secret minted at `/start` (httpOnly cookie, hash in `age_assurance_checks.claim_secret_hash`) and only once (`claimed_at`) — the `check` id in the URL is an identifier, never a credential.

---

## Parallel / Multi-Agent Coordination (anti-conflict law)

When more than one file-editing agent runs (parallel tasks, subagents, best-of-N),
follow [`.cursor/rules/parallel-agent-coordination.mdc`](.cursor/rules/parallel-agent-coordination.mdc) (always-applied).

- **Default = one isolated worktree / Cloud Agent per agent → own branch → PR merge.** Two file-writing agents in the same checkout is forbidden.
- Overlapping file sets (e.g. UI restyle ↔ logic/auth refactor on the same pages) → **serialize**, never parallelize.
- Domain ownership: `ui` (`components/**`, css), `auth`/logic (`lib/**`, `middleware.ts`, `contexts/**`, page data), `infra` (`*.config.*`, `package.json`, `migrations/**`, `.cursor/**`).
- Hard enforcement: `.cursor/hooks.json` (`check-file-ownership.py`) + `.cursor/agent-locks.json` (safe by default, `enforce:false`).
- Reconcile gate before "done": `pnpm type-check && pnpm build`.

---

## Release Gate Agent Pipeline

For repair / refactor / pre-merge, dispatch agents in this order:

1. **Stage 1 — System Scan**: `chief-ai-automation-architect`, `chief-reliability-architect`, `chief-quality-officer`
2. **Stage 2 — Domain Fix**: dispatch by problem type (see table above)
3. **Stage 3 — Skills Enforcement**: agents must load relevant skills from `.cursor/skills/`

---

## Key Skills Index

| Skill                                               | Trigger                                                                                                      |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `supabase`                                          | Any Supabase Auth / DB / RLS / SSR work                                                                      |
| `supabase-postgres-best-practices`                  | Schema design, query optimization, RLS                                                                       |
| `next-best-practices`                               | Next.js 16 App Router patterns                                                                               |
| `creator-ambassador-referral`                       | Ambassador / referral program feature                                                                        |
| `qa-gate`                                           | QA gate pipeline (gate-ui + gate-deadclick + audit:full)                                                     |
| `release-gate`                                      | Pre-merge gate sequence                                                                                      |
| `release-review-walkthrough`                        | Structured UI release review                                                                                 |
| `feature-qa-walkthrough`                            | PRD-driven dual-viewport, all-roles, all-button walkthrough                                                  |
| `page-ia-review` (`.cursor/skills/`)                | Layout/IA/tab tradeoffs, overlays, ≥44px touch targets                                                       |
| `impeccable` (`.agents/skills/`)                    | UI polish implementation pass                                                                                |
| `web-quality-audit` (`.agents/skills/`)             | Performance/a11y/SEO/CLS audit                                                                               |
| `code-check`                                        | Run `pnpm check-all`                                                                                         |
| `find-skills`                                       | Discover new skills via `npx skills find`                                                                    |
| `tdd` (`.agents/skills/`)                           | Red-green-refactor loop, seam-based testing discipline                                                       |
| `code-review` (`.agents/skills/`)                   | Two-axis review (Standards + Spec) via parallel sub-agents                                                   |
| `domain-modeling` (`.agents/skills/`)               | Maintain `CONTEXT.md` glossary + ADRs for hard-to-reverse decisions                                          |
| `diagnosing-bugs` (`.agents/skills/`)               | Disciplined repro → minimize → hypothesize → fix loop for hard bugs                                          |
| `wizard` (`.agents/skills/`)                        | Generate interactive bash wizard for manual ops steps (e.g. sprint-current.md's launch-readiness checklists) |
| `resolving-merge-conflicts` (`.agents/skills/`)     | Hunk-by-hunk conflict resolution; safe abort allowed to preserve work                                        |
| `improve-codebase-architecture` (`.agents/skills/`) | Periodic scan for module-deepening opportunities                                                             |
| `research` (`.agents/skills/`)                      | Cited-source investigation saved as a Markdown report                                                        |

Full index: [`.cursor/skills/SKILLS_APPLICATION_GUIDE.md`](.cursor/skills/SKILLS_APPLICATION_GUIDE.md) (see "工程纪律补充" section for the mattpocock/skills batch above and what was deliberately left out)

---

## Supabase MCP

Configured in [`.cursor/mcp.json`](.cursor/mcp.json). **Never put tokens in that file.**

Add to **`.env.local` only** (gitignored):

```bash
SUPABASE_PERSONAL_ACCESS_TOKEN=your_token_from_supabase_dashboard
```

The MCP launcher (`scripts/mcp/supabase-mcp.sh`) reads this variable at runtime. Allows agent to query live schema, RLS policies, and run read-only SQL.

```bash
# Example: generate TypeScript types from DB schema via MCP
supabase gen types typescript --linked
```

## Recovery boundary (2026-11-06)

This checkout was recovered from remote main at `6e5044e2801c0945646faa2b6dfd57b3bf41606e`. It contains migrations through 058 only. The prior integration worktree, migrations 059–069, November 5 HTML/PRD/implementation contract and four reported local commits have not been recovered. Do not treat the old DESIGN.md as the approved November redesign or reconstruct money migrations from a summary. Agent model selection inherits the host configuration. See docs/reports/recovery-2026-11-06.md for evidence and blockers.

## Design handoff recovered (2026-11-14)

The November HTML and PRD have now been imported byte-for-byte from the user handoff, with SHA256 manifest and original fragments under docs/design/. DESIGN_V6_REFERENCE.md and FIELD_AND_ROUTE_MAPPING.md are supplementary references; pending policies are not approved. The original application commits and migrations 059–069 remain unrecovered. The earlier recovery-boundary paragraph describes the initial recovery state only. New implementation is rebuilt against this checkout, not a merge of unavailable commits.

## Security source recovery update 2026-11-20

Migrations 059–069 are now recovered byte-for-byte from GitHub security branch commit `3caea48978813ddc706e58adfd919e8157d367ed`; see `docs/reports/m0-restored-sources-2026-11-20.json`. Earlier recovery notes describe the historical 058-only checkout, not the current source inventory. The four separately reported local commit SHAs have not thereby been recovered. Recovered SQL is not proof of deployment or application compatibility: hosted schema remains unverified, the application payment implementation is not replaced, and no production migration is authorized. Use the reviewed empty-schema bootstrap only against an explicitly isolated empty test database; never infer a production upgrade sequence from filename sorting.

## M1 source and isolated staging update 2026-11-24

Product SHA `81394d3078e968026692c7be5759e0e55d3162e9` adds public-field boundaries, production mock/geo guards, Creator role checks and real search/tag/Creator recovery. The user explicitly authorized the isolated `getfansee-staging` (`cwrvrqstueecsssqwdys`) permission patch: `migrations/20261123021538_harden_public_referral_projection.sql`, applied as remote version `20261124065052`; history and grants were rechecked. This supersedes the earlier hosted-schema-unverified statement only for the recorded metadata and patch, not all runtime policies or production. Real dual-account Auth/Storage remains BLOCKED pending secure bindings. See `docs/reports/m1-public-profiles-2026-11-24.md`. No production changes, payment activation, GitHub merge or deployment is authorized.

## M2b local verification and staging recovery 2026-12-03

Later local report-moderation candidate: `11dab11737833bcec855f357f2e95df2af785709`; see `docs/reports/report-moderation-2026-12-03.md` and its independent Fan/Creator/UI/Security reports. This adds transactional moderation, audit/column boundaries and truthful admin recovery. The reviewed `20261203082544_report_resolution_atomic.sql` was subsequently applied only to the confirmed isolated staging project as `20261203091738`, within the existing isolated development scope; no production application is authorized. The previously approved media migration is already applied only to staging as `20261203071959`; do not reapply it. Default build and fixture browsers now actually pass in the approved command environment; real Auth/API/Storage and full MVP remain unaccepted.

Subsequent authorization and execution: the user continued after the concrete media migration approval question. The unchanged reviewed migration was applied only to isolated staging as remote version `20261203071959`; see `docs/reports/m2b-staging-media-2026-12-03.md`. The not-applied/separate-authorization statements below describe the earlier checkpoint. Do not reapply this migration. User also authorized generating dedicated test accounts, but service-role runtime binding remains absent; this does not authorize production, auth bypass, fabricated verification, old object rotation, payment or deployment.

Product SHA `fce6584fc4eeb797dc117cd735079194e0f7ec70` implements private media gateway/upload/atomic post attachment and safe readers/UI. Local source, build, independent reviews and fixture browser gates pass; see `docs/reports/m2b-private-media-2026-12-03.md`. This is not full MVP or real Auth/Storage acceptance. The same authorized isolated staging project was resumed from INACTIVE and confirmed ACTIVE_HEALTHY; its history still ends at the approved M1 migration. The new draft `20261126160114_private_media_gateway.sql` is not applied and requires separate authorization. Do not auto-apply it, rotate old objects or turn on payment policy. Old URL recovery, real account bindings, native concurrency and complete design/business/legal gates remain outstanding.

## Neutral UI / KYC read checkpoint 2026-12-05

Candidate `61af08c1f3db3220d7f55d2a12957407b82d14d3` adds neutral Home/Me and safe nine-state KYC reads, with manual decisions explicitly unavailable (409, no writes). See [current scoped results and separate independent audits](docs/reports/neutral-ui-kyc-2026-12-05.md). Baseline unit777/14skip, check-all, default build and existing-page browser13 pass on unchanged product; new Home42/Me26 browser execution is BLOCKED at Chromium launch, not passed. Existing KYC webhook transaction/session/authority P0 and real integration remain open. Do not infer full35-screen or MVP completion. Follow the full route inventory and fix backend P0; no new migration is included in this checkpoint.

## Backend session/privacy increment 2026-12-05

Product `c0bda7f3b0f8b9067eaee5ac70c85910ed3db770` adds local-session webhook routing and an un-applied timestamped KYC-private/founding guard patch. [Latest evidence](docs/reports/kyc-binding-2026-12-05.md) supersedes older check totals: root unit805PASS/14SKIP and check-all PASS; independentKYC95/SQL75 local checks PASS. Default build remains BLOCKED at sandbox EPERM and candidate browsers NOT RUN. Do not silently reuse the old product build for this changed backend. Full transaction/receipt/authority and age callback P0 remain; no new remote migration or launch authorization.

## Default build and age CAS recovery 2026-12-06

Candidate `f43206325892494a2be88a9b8e53ecd0b4f729d4` closes the localbuild blocker and passes Home42/Me26/pages13 with explicit executionSHA provenance;8e source also passed837units/14skip and check-all. DefaultTurbopack persists failed process/socket results: if changing command permissions after EPERM, stop builds and quarantine `.next/cache/turbopack` before a single fresh default retry. Do not switchbundlers or clear everycache routinely. Agecallback/webhook now share boundpendingCAS, so the oldcheckId-only overwrite description is historical; KYC multitable/receipt/authority issues remainP0. Staging-only privacy applyreceipt exists, readback stillpending; do not reapply or infer fullRLS acceptance. [Current evidence](docs/reports/local-validation-and-age-cas-2026-12-06.md).

## Identity event transaction checkpoint 2026-12-07

Candidate `9566f8a217184879e6cfbe5ee702316bc7e5d97f` replaces identitywebhook partialwrites with a service-only invokerfactRPC and removes identity-triggered age/Creator/award/referral writes; old eventP0 text in historical reports is superseded within this scope. Newmigration is not yet appliedremotely; currentcode needs it before realenvironment integration. The legacy verify-kyc-flow script is intentionallyblocked because its directgrants/oldreceipt checks are not validacceptance; do not bypass its guard. [Currentevidence](docs/reports/identity-transaction-2026-12-07.md). Resource-limitedintegration checks remainseparate; reuse unchangedpassed scopes with originalSHA rather than rerunningwhole suites. No productionmigration/deployment is authorized.

## Auth / Creator UI checkpoint 2026-12-07

Product75e8b6b9b679bb57ba4bd321e5d5acabbd3b160c passes scoped synthetic Auth/Creator UI acceptance with original per-case executionSHA and preserved FAIL histories. Defaultbuild and finalCreator2 actually passed here; unchanged suites were not repeated. See [evidence and separate Fan/Creator/UI/Security conclusions](docs/reports/auth-creator-ui-2026-12-07.md). This does not prove real Auth/Storage, all35screens or full MVP. Next independent writers own Creator library route-local files, posts field projection and newKYC session lifecycle; migration writer is serialized.
