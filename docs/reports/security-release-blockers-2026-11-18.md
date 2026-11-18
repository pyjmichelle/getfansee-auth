# Security verification and release blockers

Date: 2026-11-18. This supersedes the dependency/verification snapshot in the November 14 first-batch report; it does not declare all product functions or real-money release accepted.

## Completed corrections

- Profile loading now requires the authenticated user's complete editable data, not an incomplete SSR snapshot. Failed reads expose Retry without allowing a blank bio to be saved as null. Abort/version guards prevent stale reads from overwriting newer reads, edits or writes.
- The full profile request, including body parsing, has a 10-second cancellable deadline. Timeout remains a current error so the page can offer Retry; obsolete requests cannot alter current state. Timer/listener cleanup and deferred-response cases are tested.
- Both profile APIs enforce a shared field whitelist and nullable-clearing contract. Actual nonempty writes require a returned matching user row. Empty no-op updates intentionally do not write or require a row; this is not proof that a profile row exists.
- Paid post KYC and payment feature gates give NODE_ENV/VERCEL_ENV production priority over test flags. The inherited mock-recharge route now uses the same safe gate: production returns 403 before authentication/admin-client/RPC access even when test flags are retained. Existing nonproduction test behavior is preserved.
- Discover cards have accessible link names, the business error alert has a distinct name, and the profile arrow uses the shared SVG icon. No business success script from the source HTML was adopted.

An independent QA harness also reproduced an avatar/general-save account-switch race in the prior candidate. It has now been corrected with client owner/generation guards and a server-side optional expected-owner precondition. A mismatched `X-Expected-User-Id` returns 409 without persistence; it never grants authority and writes remain authenticated-user scoped. Upload/save completion, success/error feedback and busy cleanup are ignored after an owner or operation generation change. Deferred-operation and API compatibility tests exercise these paths. Other application mutations and cached lists are outside this narrow fix and still require complete multi-account integration coverage.

## Dependency hardening and remaining FAIL

The initial full `pnpm audit --json` snapshot reported 7 critical, 73 high, 84 moderate and 15 low findings. After reviewed updates it reports **0 critical, 4 high, 18 moderate and 2 low**. The command still exits nonzero: dependency security is **FAIL**, not a zero-vulnerability PASS. Counts are registry snapshot findings/path matches, not proof that every advisory is reachable in production.

Exact framework/tool versions: Next 16.4.1, Sentry Next.js 10.75.2, Vitest/UI/coverage 4.1.12, Vite 7.3.7 and PostCSS 8.5.23. Supabase remains SSR 0.12.0 with supabase-js 2.108.2. Targeted same-major dependency overrides patch affected protobufjs, glob/parser/URI utilities, DOMPurify and related build packages. OpenTelemetry API is pinned to 1.9.1, satisfying Sentry's ^1.9.1 and SDK peers below 1.10. No peer-version warning remains in the final install.

The main CI workflow now runs the isolated unit behavior suite before build; resource-dependent integrations remain a separate validation step. Hosted CI has not been executed.

The lockfile is updated and frozen installation succeeded. No audit advisory is ignored; no threshold was increased; no forced major dependency rewrite, node_modules edit or bundler alias was used. Dependency lifecycle approval remains limited to esbuild and sharp. Optional unapproved Sentry CLI/agent-browser scripts are not treated as verified functionality; browser tests use the separately installed official matching Playwright runtime.

Remaining high findings:

| Package / advisory                               | Actual path / boundary                                                                                                                    | Required follow-up                                                                                                                                                                                                                                  |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| serialize-javascript 6.0.2 / GHSA-5c6j-r48x-rmvq | Sentry webpack plugin → webpack → terser-webpack-plugin; malicious RegExp/Date objects supplied to serialization are the advisory trigger | Upgrade the owning build-tool chain and validate the 6→7 compatibility change; do not force an incompatible transitive major merely to silence audit                                                                                                |
| zod 3.25.76 / GHSA-mrhx-c7xc-m3w5                | Direct schema dependency; advisory concerns oversized invalid collections and issue allocation                                            | Inventory reachable collection validation and body limits; perform a dedicated Zod 4.6.6+ migration with resolver/environment/schema compatibility tests. Current profile schemas are object/string fields, not proof of whole-application immunity |
| picomatch 2.3.2 and 4.0.4 / GHSA-fc5q-39xc-vjpf  | lint-staged/micromatch and ESLint/typescript-estree/tinyglobby; two findings                                                              | Registry reports no patched version. Keep glob patterns under trusted repository configuration, prevent user-supplied glob execution, monitor upstream and replace/update the owning tools when a reviewed fix exists                               |

Moderate/low findings remain in the archived full report and require triage. Their existence is not concealed by critical-count improvement. No claim of production exploitability or immunity is made solely from the scanner.

## Inherited database and financial release blockers

These were independently identified from the recovered code/schema. They are not new Discover/profile regressions, and have not been declared repaired:

| Finding                                               | Evidence / limit                                                                                                                                                                                                                                                                                                                        | Release requirement                                                                                                                                                                                                   |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sensitive profile-column writes through Data API      | migrations/006 has owner-row UPDATE policy; no protecting column ACL/trigger was found in recovered migrations. If authenticated retains broad UPDATE grants, flags such as age_verified/is_verified/is_banned may be self-editable. The recovered CHECK only permits fan/creator, so this report does not claim direct admin promotion | Inspect actual isolated schema grants/triggers; protect privileged columns and prove direct REST attempts fail. API whitelists alone are insufficient. Hosted exploitability is BLOCKED, not confirmed by a live test |
| Withdrawal idempotency not bound to actor and payload | migrations/056 request_withdrawal looks up a global idempotency_key and returns the old request before comparing creator/method/amount; API forwards the client key                                                                                                                                                                     | Database-authoritative creator+payload binding, same-payload replay and changed-payload conflict tests; prove two creators sharing a key cannot reveal or reuse another request                                       |
| Funded/earned balance mixing                          | Recovered 051–058 funding and settled Creator earnings use the same available wallet; reported migration 065 is missing                                                                                                                                                                                                                 | Restore or deliberately reimplement separation against an isolated database, with reconciliation/refund/withdrawal/concurrency evidence before real funds or Peeks release                                            |

No production migration is authorized or executed. No missing migration number or deployed schema version is invented. See [ledger gaps](ledger-recovery-gap.md), [economic draft](../design/peeks-economy-contract-v0.md) and [implementation contract](../design/implementation-contract.md).

## Actual verification

| Check                                           | Status  | Scope                                                                                                                |
| ----------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------- |
| Governance checker                              | PASS    | Zero findings                                                                                                        |
| Governance behavior suite                       | PASS    | 13 tests                                                                                                             |
| Unit suite on updated dependencies              | PASS    | 284 tests; 14 existing integration tests SKIPPED, not passed                                                         |
| pnpm check-all                                  | PASS    | TypeScript, lint, formatting and three source-security checks; original warning budget retained                      |
| pnpm build                                      | PASS    | Next 16.4.1 production build with non-secret localhost Supabase placeholders                                         |
| Discover Chromium regression                    | PASS    | 5/5, official Playwright 1.57 Chromium build 1200, running production build; API responses are explicit UI fixtures  |
| Dependency advisory scan                        | FAIL    | 0 critical / 4 high / 18 moderate / 2 low remain; no ignored advisories                                              |
| Real Auth/RLS/DB/provider/financial integration | BLOCKED | Local stack image unpack blocked by ENOSPC; connected migration history blocked by PostgreSQL 28P01; no DB tests ran |
| Full application QA/E2E and hosted CI           | NOT RUN | No claim based on fixture UI tests or local checks                                                                   |

The original design's 35 screens and six principal panels were rendered and viewed; this is source inspection, not 35 implemented production screens. [First-batch report](design-v6-batch-2026-11-14.md) and [source walkthrough](../design/browser-walkthrough.md) describe that boundary. Existing-page migrations and new chat/bundle/custom/mass-message/reward modules remain outstanding; economic/compliance decisions remain unapproved.

Final independent QA, UI and Security reports must bind the same complete integration SHA and are saved outside the product branch to avoid changing the audited commit. No push, merge, deployment, production migration, real payment or credential change has occurred.

CI follow-up: the isolated unit suite and 12 local-runner process tests are required before build. Mutating QA/E2E jobs now reject hosted database origins and require an explicitly provisioned local stack. Removed the inherited migration-036 auto-apply step, which exposed a management token and swallowed failure. No migration script or database was executed. See [local QA evidence](local-qa-environment.md) for actual resource failures. These workflow changes are locally reviewed; hosted execution remains NOT RUN.
