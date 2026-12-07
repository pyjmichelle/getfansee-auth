# Identity facts and truthful Creator UI — 2026-12-07

Reviewed frozen candidate: `9566f8a217184879e6cfbe5ee702316bc7e5d97f`. Product execution baseline: `a315691859f297f589801d0069847168916000f7`. Their difference is solely the KYC browser runner/README; product code and all other tests are unchanged. This is a scoped local acceptance, not complete non-payment launch approval.

## Delivered behavior

The versioned service-only invoker RPC persists receipt, current identity verification, provider session and audit within one PostgreSQL statement. Local session/current verification locks determine the subject; no external user or vendor metadata grants authority. Raised errors or zero-row writes abort the whole statement, including its receipt. The signed-core fact key uses UTF-8 byte-length prefixes and SHA256 over session/status/type; unsigned event IDs, body timestamps and Date.now no longer determine idempotency.

Identity Approved records an identity fact only. It no longer changes age eligibility, Creator role, public verification, founding or referral qualification. Strict same-session transitions, stale sessions and unsupported data/entity events are explicit; unknown vendor statuses do not overwrite current state. Vendor reconsideration and Creator approval policy remain separate requirements.

The card and onboarding no longer claim an active Creator account or auto-redirect to Studio when identity passes. Studio requires current authentication, matching user/profile/owner IDs and an actual Creator role. Reading failures show retry, owner changes hide old data immediately, and cancelled or late results cannot restore an earlier identity. Onboarding profile failures hide the empty form and allow keyboard retry.

The obsolete hosted verifier is deliberately blocked before its environment-file access/client construction/database mutations. It previously wrote qualification flags and verified the obsolete receipt table, so its old simulation cannot be used as a current gate. Its historical assertions are retained; the current real SQL regression and UI behaviors replace false success claims. Running it now exits1 with explicit BLOCKED guidance, not success or a skipped critical gate.

## Executed evidence and no-repeat policy

| Check                                     | Actual result and provenance                                                                                                                             |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Full unit                                 | 869 PASS,14 existing integration skips; actually executed ata315; raw `/tmp/getfansee-identity-transaction-unit.log`                                     |
| check-all                                 | PASS ata315, raw `/tmp/getfansee-identity-transaction-check-all.log`                                                                                     |
| SQL transaction                           | 106 PASS in actual local PGlite, raw `/tmp/getfansee-identity-transaction-sql.log`; no native multi-connection/vendor claim                              |
| Default build                             | PASS ata315, actual default Turbopack command                                                                                                            |
| Home / Me / existing pages                | 42 /26 /13 PASS ata315, actual reports and logs                                                                                                          |
| New identity UI cases                     | 18 original PASS ata315 plus only the two previously failed cases rerun and PASS at956;20 unique accepted behaviors in the coverage manifest             |
| Independent Fan / Creator / UI / Security | Scoped read-only acceptance at the same956; reviewers inspected code, real SQL assertions and raw result/hash provenance without rerunning passed suites |

The original20-case report remains FAIL with18PASS/2FAIL; its process exit1 is preserved. Both failures were the exact local `/placeholder.svg` request blocked by the fixture, after the business recovery assertions succeeded. The corrected driver serves only same-origin GET `/placeholder.svg` without query from the real public file, records its hash, and still rejects every other unknown request. The filter accepts only an exact existing scenario; empty/unknown/zero selection fails. The new report contains exactly the two selected widths, not a falsely relabelled full run.

`/workspace/getfansee-neutral-evidence/identity-acceptance-summary.json` maps each of20 unique cases to its actual PASS source and report SHA256. The old reports/gate-summary are not rewritten. No full unit, build, Home, Me or existing-page rerun occurred after this fixture-only correction. The14 integration skips are the existing isolated-resource backlog, not14 new defects or new passed checks.

Independent reports: [Fan](identity-fan-qa-2026-12-07.md), [Creator](identity-creator-qa-2026-12-07.md), [UI](identity-ui-audit-2026-12-07.md), [Security](identity-security-audit-2026-12-07.md).

## Deployment and remaining scope

New identity transaction SQL is **not yet applied remotely** at this checkpoint. Isolated staging already accepted the earlier private-KYC/founding patch as20261206130836, with success receipt and migration-history evidence; effective post-migration ACL readback remains unaccepted. Never reapply a migration merely because a readback timed out. No production migration, credential change, payment, merge or deployment occurred.

Remaining high-priority lifecycle work: external session creation/recording/audit recovery and competing create/upsert; real Auth/email/API/vendor/Storage and native concurrency; Creator manual-review policy and complete operations workflow. The previously fixed age callback checkId-only overwrite issue remains fixed, with local bound pending-CAS and persisted-state tests; real vendor/native concurrent acceptance is still separate. Do not relist the new RPC's transaction/idempotency/no-qualification fixes as unchanged old defects.

Receipt Auth deletion cascades; no permanent immutable-retention promise is made. Provider/workflow/new-status compatibility requires actual integration. Curated definer-view advisor errors and leaked-password warning still require disposition; this is not a full database security pass.

Next visible delivery is the scoped Auth family and public Creator page redesign, on isolated writer branches; their source delivery is not accepted until their own relevant UI checks pass. Shared Auth/SDK/API/media and financial boundaries remain intact. Full35-screen/business/legal/operations completion is still outstanding. [Delivery plan](../planning/mvp-delivery-and-acceptance-2026-12-06.md).
