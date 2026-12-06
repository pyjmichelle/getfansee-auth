# Local validation recovery, neutral UI and age CAS — 2026-12-06

Frozen reviewed candidate: `f43206325892494a2be88a9b8e53ecd0b4f729d4`. Product and unit execution baseline: `8e1e5ed9cd678066d3ef0c5b6a22a7db186a794d`. Their only difference is the Home runner's text-line measurement; production code, other runners and unit sources are identical. This checkpoint closes the local build/browser blocker and three visible neutral UI defects, not node0's real-service readiness or the full non-payment MVP.

## Implemented and independently checked

- Restored the unchanged default Next16.4.1 Turbopack build. The old persistent cache stored an EPERM pool-bind failure in `00000048.sst`; merely granting command network access reused that failure. Quarantining `.next/cache/turbopack`, with the permitted socket environment, produced a successful fresh build. Syscall trace records successful native pool bind/listen and zero EPERM; no bundler switch, alias, dependency mutation or gate relaxation occurred. Quarantined evidence remains outside the repo.
- Fixed mobile Start Creating white-on-white text/icon, Bio text clipped by the generic pill radius, and the 768px search prompt wrapping. The independent UI reviewer actually viewed images at six widths. Creating text/icon computed contrast is16.90:1; Bio first characters are visible; search is one-line ellipsis and its keyboard action executes.
- Browser fixtures now use the actual production Sonner wrapper and RootLayout's richColors/top-center and html.dark settings. This improves fixture fidelity without claiming stable toast contrast acceptance. Tests additionally measure Bio geometry, CTA contrast and keyboard search. Mobile nested-wallet dismissal waits for actual unmount and verifies genuine focus return. Range rect fragments now count as one row when their top coordinates match; the raw rectangles remain recorded.
- Age browser callback and webhook share the exact check/provider/session/pending compare-and-set, then read the committed winning state. Database errors and incomplete writes fail closed. Secret, passed, unclaimed and unexpired are required in the single claim UPDATE. This closes the previously recorded callback-overwrites-webhook defect within the local behavior scope. It does not prove native concurrent/vendor acceptance or fix KYC's separate multi-table transaction.

## Actual verification

| Check                                         | Result            | Execution and evidence                                                                                                                      |
| --------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Governance                                    | PASS              | Current source, no findings                                                                                                                 |
| Full unit                                     | 837 PASS /14 SKIP | Actually executed at8e; sources unchanged atf432. `/tmp/getfansee-20261206-unit.log`;54 pass files/3 skip files                             |
| `pnpm check-all`                              | PASS              | Actually executed at8e, exit0; unchanged sources. `/tmp/getfansee-20261206-check-all.log`                                                   |
| Default `pnpm build`                          | PASS              | Actually executed at8e, exit0; default Turbopack; `history/8e1e5ed/build.log`                                                               |
| Home browser                                  | 42 PASS           | Actually executed atf432, exit0; six widths, seven cases each; source/CSS hashes checked                                                    |
| Me browser                                    | 26 PASS           | Actually executed at8e, exit0; unchanged product and runner, original report SHA retained                                                   |
| Existing Discover/search/tag/Creator browsers | 13 PASS           | Actually executed at8e, exit0; unchanged app and runner                                                                                     |
| Independent QA and Security                   | 66 PASS each      | Each separately executed age32+claim6+webhook28 at8e; shared set, do not add to full-unit count                                             |
| Prior KYC/privacy regression                  | Scoped PASS       | KYC95/SQL75 independently executed atb87 before this age increment; privacy SQL unchanged. PGlite is not hosted Auth/RLS/native concurrency |
| Real Auth/email/API/Storage/vendor            | BLOCKED / NOT RUN | Safe runtime capability bindings still absent, no test accounts provisioned or fabricated verification                                      |

The final gate-summary explicitly marks build/Me/existing pages as reuse of8e and Home as newf432 execution. It does not relabel historical JSONs. Oldb5 Home38PASS/4FAIL and8e Home41PASS/1FAIL are retained under history; neither is rewritten as success. The corrected768 case proceeds beyond the line assertion through Enter, search input and result assertions.

Evidence root: `/workspace/getfansee-neutral-evidence/`. Relevant history: `history/b5abac6`, `history/b87f9cc`, `history/8e1e5ed`. Local browser results use real React/generated CSS but synthetic Auth/API/Storage/wallet/navigation, so they do not demonstrate real persistence or customer-service acceptance.

## Separate independent acceptance

- [Fan QA](node0-fan-qa-2026-12-06.md)
- [Creator QA](node0-creator-qa-2026-12-06.md)
- [UI walkthrough](node0-ui-audit-2026-12-06.md)
- [Security audit](node0-security-audit-2026-12-06.md)

All reviewed the same frozenf432, with execution provenance recorded. Reviewers did not modify product code.

## Isolated staging and remaining work

The user approved the full delivery plan including isolated migration verification; the previously confirmed writable staging remains `cwrvrqstueecsssqwdys`. Today its connection returned ACTIVE_HEALTHY, PostgreSQL17.11 and the prior three timestamped migrations. Catalog precheck confirmed client SELECT on the two raw KYC tables and absent founding guard. The reviewed permission patch was applied only here; MCP returned success. Raw query and source SHA256 `44c625dfb366975848c37ce5f8010460da9e91562906ecbdae5d04524bbd89b1` are preserved in `staging-privacy-apply.json`. Independent remote version/effective-ACL readback is still pending at this report's initial checkpoint. Do not reapply or claim complete hosted RLS acceptance from the receipt alone.

Security advisors still report three SECURITY DEFINER view errors (`ambassador_referrals_safe`, `public_profile_labels`, `public_creator_profiles`), one leaked-password-protection warning and nine RLS/no-policy informational findings. These must be examined against intentional restricted projection/service-only designs, rather than blindly converting views and breaking authorization. The advisor result is not clean. No production changes occurred.

Remaining release blockers: KYC receipt before business persistence, missing state CAS/full transaction, unsigned event identity, automatic age/Creator/award/referral grants, external session-creation recovery, real resources, all remaining UI/business/legal/operations nodes. The next identity transaction branch is development work, not already integrated or accepted at this frozen candidate.

Fourteen skipped integration checks remain Posts5, Paywall5, Wallet4. Some include real Auth/DB and non-payment reads; financial ones require a paused-payment contract before execution. Do not simply remove their skips or run funded fixture setup. UI still has nested-modal IA debt, and complete focus trapping, Tip, physical safe areas/soft keyboard and stable toast contrast remain unaccepted. Original35 screens are not all delivered. [Full execution plan](../planning/mvp-delivery-and-acceptance-2026-12-06.md) and [route inventory](../planning/ui-rollout-2026-12-04.md) remain active.
