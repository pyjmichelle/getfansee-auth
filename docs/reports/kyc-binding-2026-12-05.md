# KYC privacy and local-session binding — 2026-12-05

Reviewed product candidate: `c0bda7f3b0f8b9067eaee5ac70c85910ed3db770`. Sources: independent writers `1dbec1d8673aeb1c4d6070bbcf4647982deafd48` and `d7b2f47c4bd9090b7bbe2a70521f571fcf875a81`, integrated after the [neutral UI checkpoint](neutral-ui-kyc-2026-12-05.md). Six files changed in this backend batch. No frontend, money unit, payment rail or eligibility policy is replaced. **Full KYC and non-payment MVP release remain BLOCKED.**

## Implemented

The new timestamped migration revokes PUBLIC/anon/authenticated table and explicit column privileges on `kyc_sessions` and `kyc_events`. An independent trigger protects `profiles.is_founding_creator` on INSERT and UPDATE, retaining the existing 069 guard. This prevents new raw session-token/payload reads and direct client award grants; it does not repair historical grants, exposed sessions or incorrectly awarded badges. Existing service-role access and ordinary registration/profile editing are retained. **The new migration has not been applied to staging or production.**

The webhook now resolves the workflow and owner from persisted KYC/Didit-age session bindings. Unsigned `vendor_data` cannot select a different owner or age branch. Unknown bindings, ambiguous bindings, failed reads and failed necessary updates return 503. Invalid payload shapes return 400 before database access. Old KYC sessions are explicitly skipped before consuming a receipt; current verification updates require owner and current-session equality. The age webhook updates only its exact check/provider/session while pending. These changes narrow the attack surface; they do not implement a transactional callback protocol.

## Actual checks

| Check                                       | Status               | Evidence                                                                                                                              |
| ------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Governance                                  | PASS                 | `python scripts/agents/check-governance.py`, no findings                                                                              |
| Full unit suite                             | PASS 805; SKIPPED 14 | Root actually executed at candidate; 53 files passed / 3 skipped. `/tmp/kyc-binding-unit-20261205.log`                                |
| `pnpm check-all`                            | PASS                 | Root actually executed at candidate; warning policy and assertions unchanged. `/tmp/kyc-binding-check-all-20261205.log`               |
| New privacy SQL                             | PASS 75              | Writer and root independently executed local PGlite; QA independently reran at integrated candidate                                   |
| Independent QA KYC                          | PASS 95              | 65 unchanged consistency + 2 unchanged client + 28 new binding tests, actually executed at candidate                                  |
| Independent Security                        | Scoped PASS          | Actually executed KYC95 at candidate; privacy75 + 9 additional adversarial checks at unchanged migration source `1dbec1d`             |
| UI contract increment                       | Scoped source PASS   | Independent reviewer confirms no frontend change; public nine-state read/DTO/manual409 contract unchanged                             |
| Default build                               | BLOCKED              | Actually attempted at candidate, process exit1: Turbopack local-process port bind EPERM; not a successful build                       |
| Candidate browser regressions               | NOT RUN              | Default build did not complete. Earlier neutral fixture Chromium launch also failed with EPERM; no new candidate screenshots accepted |
| Hosted migration/API/RLS/vendor/concurrency | NOT RUN / BLOCKED    | No new remote DDL, account creation, payment or deployment                                                                            |

The attempted permitted local verification command was `python /workspace/getfansee-neutral-evidence/run-gates.py c0bda7f3b0f8b9067eaee5ac70c85910ed3db770`. Calls requesting additional OS permission did not return a launched process and the tool runtime was replaced; read-back found no running verifier or new successful result. This is not an automatic approval-review rejection and is not a code-test pass. Do not endlessly resubmit or reuse an older build as this changed-backend candidate's build.

## Separate independent paths

[Fan QA](kyc-binding-fan-qa-2026-12-05.md) and [Creator QA](kyc-binding-creator-qa-2026-12-05.md) pass only their local source/unit/SQL scopes. [Security audit](kyc-binding-security-2026-12-05.md) and [UI review](kyc-binding-ui-2026-12-05.md) preserve the outstanding global blockers. The reviewers are different agents from the writers and did not edit product code.

## Remaining blockers and next work

1. Run the unchanged default build and browser suite in a working permitted local command environment, or an explicitly isolated matching CI runner. Current source must remain frozen until this gate is resolved; do not declare the neutral design accepted from source review alone.
2. Implement one database transaction for local session/current-status validation, event receipt, identity state and audit. Current read/update sequences still race; the processed receipt is still inserted before later writes, so failed work can be swallowed by a duplicate retry. Use a stable authenticated event identity, not unsigned event_id/body timestamp or Date.now fallbacks. Historical processed receipts are not proof of successful business completion; do not blindly replay them.
3. Separate identity approval from age, Creator publication/role, founding and referral eligibility. The current automatic side effects remain a release blocker. No new age threshold, expiry, commission or reward policy is approved by this patch. Manual review remains unavailable (409), not completed.
4. Unify age callback and webhook terminal-state writes: only the webhook has check/session/provider/pending compare-and-set; the existing browser callback still writes via a broader checkId path. Actual concurrent ordering and cross-table binding remain unverified.
5. Make session creation recoverable across provider timeout, persistence and audit failure. A local SQL transaction alone cannot provide exactly-once external HTTP creation. Keep uncertain attempts blocked pending reconciliation rather than automatically issuing another provider request.
6. Securely bind isolated runtime capabilities, then provision dedicated accounts and execute real Fan/Creator/Auth/Storage/KYC/moderation tests. Continue all pages and missing non-payment business modules from the [35-screen/59-route inventory](../planning/ui-rollout-2026-12-04.md). Legal, privacy, jurisdiction, age evidence and launch operations still require their own evidence.

No production migration, real payment, production credential change, GitHub merge or deployment occurred.
