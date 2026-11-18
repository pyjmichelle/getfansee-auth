# Isolated local QA environment — 2026-11-18

Source baseline: `b47882f48f4e86d7dfb5ec47ed5766d876a469a6`.
Helper branch: `infra/isolated-local-qa`, worktree `/workspace/getfansee-local-qa`.

## Resource ownership and current evidence

The root agent owns all container creation and health checks for project
`getfansee-qa-root-20261118` in
`/workspace/getfansee-tooling/local-qa/root-stack`. This helper branch creates no
containers, networks, volumes, accounts, schema, or credentials. Actual stack startup was attempted by root and is BLOCKED by local storage capacity; schema application, Auth, and RLS have not run. No service health or loopback port binding is claimed.

Read the Supabase and Cloud runtime Docker/Packages skills before setup. Managed
Docker endpoint is `unix:///var/run/docker.sock`. Preserve `DOCKER_CONFIG`; unset
inherited `DOCKER_HOST`, `DOCKER_CONTEXT`, `DOCKER_TLS`, `DOCKER_TLS_VERIFY`, and
`DOCKER_CERT_PATH` when explicitly selecting this endpoint. Do not inspect registry
credential files, restart the daemon, or operate on existing unrelated resources.

The initial helper agent's default sandbox Docker probe returned permission
denied. A request combining additional socket filesystem access and network
permission stalled in the tool broker and was interrupted. A subsequent request
using network permission only also stalled before a shell session was returned;
no helper-side image pull or stack start occurred. Root independently verified
Docker server `29.9.2` using network additional permission only. These are distinct
tool outcomes, not evidence that the Docker daemon is broken.

Root downloaded official Supabase CLI `3.2.0`, but even `--version` / `--help`
attempted to create `/home/agent/.supabase` and hit `EROFS`. Do not change `HOME`,
copy credential directories, or request home write access to work around it.
Root verified official pinned CLI `2.81.3` at
`/workspace/getfansee-tooling/supabase-cli-v2-root/supabase`; its `--version` and
`start --help` work. The help captured in `/tmp/getfansee-supabase-start-help.txt`
confirms `--workdir`, `--network-id`, and `--exclude`. Excludable names are
`gotrue,realtime,storage-api,imgproxy,kong,mailpit,postgrest,postgres-meta,studio,edge-runtime,logflare,vector,supavisor`.
Do not use `--ignore-health-check` to label an unhealthy service ready.

## Migration inventory, not an executable replay manifest

Run this read-only inventory from any directory:

```sh
node /workspace/getfansee-local-qa/scripts/qa/local-migration-inventory.mjs > /tmp/getfansee-local-migration-inventory.json
```

It emits every checked-in SQL filename with SHA256 and classification. The source
tree ends at `058_payout_rpc_hardening.sql`; numeric files 039 and 057 are absent.
No 059–069 migration is reconstructed. Numeric prefixes repeat at 002, 005, 019,
020, 024, and 029. Repeated numbers alone do not establish equivalent scripts:
019 likes/wallet and 020 notifications/tags address different features.

| File(s)                                                        | Evidence and treatment                                                                                                                                                                                         |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `001_init.sql` vs `002_fix_profiles_schema.sql`                | `docs/archive/legacy_reports/README_TEST.md` prerequisites describe 001 for a new DB **or** 002 for an existing DB. This is historical setup guidance, not proof of a complete forward chain.                  |
| `002_fix_profiles_schema_clean.sql`                            | Header identifies a cleaned existing-database repair variant. No repository documentation found that establishes a canonical choice between the two 002 files; selection remains unresolved.                   |
| `005_paywall.sql` / `005_paywall_clean.sql`                    | `docs/archive/legacy_reports/SQL_EXECUTION_GUIDE.md` explicitly recommends original 005, with clean 005 as a fallback on syntax problems. They are alternatives, not two mandatory forward steps.              |
| `005_verify_paywall.sql`                                       | `docs/archive/legacy_reports/PAYWALL_STATUS_CHECK.md` calls it a structure check. Diagnostic, not forward schema.                                                                                              |
| `024_atomic_unlock_ppv.sql` / `024_atomic_unlock_ppv_safe.sql` | Safe file header identifies the alternative SAFE VERSION; `docs/reports/prelaunch-full-acceptance-report-20260228.md` references the safe file. Neither reference proves applying both is correct.             |
| `024_pre_check.sql`                                            | File header explicitly says pre-migration check; contains diagnostic SELECTs.                                                                                                                                  |
| `024_rollback.sql`                                             | File header explicitly says rollback; drops the RPC and idempotency column. Exclude from forward application. Also referenced as rollback precedent in `docs/planning/creator-ambassador-referral-program.md`. |
| `029_create_storage_buckets.sql` / `029_rls_policies_only.sql` | First creates buckets plus policies; second drops/recreates policies only. No repository doc found establishing when to choose the partial variant. Do not silently claim an authoritative choice.             |

Static replay blocker: `001_init.sql` uses unsupported PostgreSQL
`CREATE POLICY IF NOT EXISTS` syntax 16 times. Blind `psql` execution with
`ON_ERROR_STOP` will fail at the first policy statement. Removing `ON_ERROR_STOP`
would conceal a partially applied schema. Any local compatibility transform or
explicit replay adapter must be documented separately with its exact source hash,
changes, and real database verification. This branch does not modify migrations
or execute SQL. It has not proven that all later source files replay successfully.

## Existing integration suite: 14 real checks, with contract risks

`tests/integration/api/{posts,paywall,wallet}.test.ts` contains 5 + 5 + 4 tests.
They use `describe.skip` only when `NEXT_PUBLIC_SUPABASE_URL` or
`SUPABASE_SERVICE_ROLE_KEY` is absent. Providing local values activates real
Supabase admin setup, password login, HTTP requests, and cleanup; it does not
guarantee that fixtures or assertions match current contracts.

- All authenticated requests send `Authorization: Bearer <access_token>`. Current
  `requireUser()` resolves `getCurrentUser()` through the cookie-backed SSR client
  in `lib/supabase/server.ts`. A successful password login in a separate JS client
  does not attach its session cookie to these HTTP requests. Record resulting
  authentication failures faithfully; do not introduce a test-mode auth bypass.
- Wallet tests call `/api/wallet/balance` and `/api/wallet/transactions`; the source
  tree contains only `/api/wallet/recharge` under `app/api/wallet`. These tests may
  receive 404 independently of database readiness.
- Posts tests assert `data.post` and `data.post.price_cents`; current POST
  `/api/posts` returns `{success:true,postId}`. Auth success alone cannot satisfy
  those old assertions. Its invalid-price error assertion also needs actual
  execution against the current service error mapping.
- Creator fixtures send `user_metadata.role` and also upsert profiles. User-editable
  metadata must never grant authorization. Fresh local creator/KYC fixtures need
  explicit administrator-controlled profile/verification fields matching the
  current schema; retain production creator authorization checks.
- Fixtures ignore several Supabase setup errors. Report any setup/schema failure
  before attributing later assertions to an application regression. `creators`
  setup omits fields required by the initial 001 schema; the final applied schema
  must be inspected before treating that fixture as valid.
- These 14 tests do not call mock recharge. Other E2E suites do; keep those results
  separate from production payment-boundary evidence. `NODE_ENV=development`
  itself enables simulated payments in `lib/payments-live.ts`, even with explicit
  test switches false. Validate production payment behavior with a production
  build/start and no provider credentials; never make a real payment.

## Local-only command wrapper

`scripts/qa/local-run.mjs` launches an explicitly chosen command using a private
runtime JSON file and a narrow inherited environment. It accepts the CLI v2 status
JSON names `API_URL`, `ANON_KEY`, `SERVICE_ROLE_KEY` (or equivalent app variable
names), optionally under an `env` object, plus optional `PLAYWRIGHT_BASE_URL`.
Keep generated local values in
`/workspace/getfansee-tooling/local-qa/runtime-config.json` with mode 0600.
Do not copy `.env` / `.env.local` or print that JSON to chat or logs.

```sh
node scripts/qa/local-run.mjs /workspace/getfansee-tooling/local-qa/runtime-config.json -- node --version
```

The wrapper requires plain explicit-port `http://127.0.0.1` API/app origins,
rejects dotenv files in the command's current directory, strips inherited provider
credentials and payment switches, and sets test/auth mocks false. Run it from a
clean QA worktree whose dotenv files are absent. It does not verify container
identity, enforce command behavior, bind app ports, seed a database, or sanitize
child command output. Only pass reviewed QA commands. Root must separately verify
actual published ports bind to loopback and services use the intended isolated DB.

Verification so far: both new scripts pass `node --check`; the inventory runs
without network or Docker access. No application code, existing tests, lockfiles,
or migrations are changed by this branch. App build/type checks remain the root
integration gate; this documentation/helper change does not claim app QA passed.

## Root execution results and remaining blockers

On 2026-11-18 root initialized a new, exclusive CLI 2.81.3 local project, preserving all existing worktrees and credential files. The selected core Supabase image pull/unpack failed with `ENOSPC`. A bounded fallback using a new `postgres:17-alpine` container, no network, and a 256 MiB temporary data mount also failed while Docker's rootless VFS unpacked layers. No PostgreSQL engine or migration statement ran. Static SQL findings above are not engine validation.

Root pruned only unused packages in its own pnpm tooling store and removed its own unused incompatible CLI 3 download; a second image failure demonstrated that the available approximately 0.9–1.2 GiB was insufficient. No Docker system prune, unrelated container/image deletion, migration edit, or home-directory workaround was used. Final container queries found no container matching either root-owned attempt. Private startup logs remain outside Git, with directory mode 0700 and file mode 0600; no runtime keys or test accounts were generated.

Read-only connected Supabase metadata listed an active `getfansee-staging` project. Its branch list was empty, and listing migration history failed with PostgreSQL `28P01` password authentication failure. No schema/history was recovered; no customer rows, project keys, credential changes, branch creation, or database writes were requested. Healthy project metadata does not establish a working database connection.

Result: real Auth/RLS/DB/financial integration is **BLOCKED**. The 14 existing resource-gated integration cases remain **NOT RUN / SKIPPED**, never counted as passing. Required next inputs are sufficient isolated container capacity, a working authorized read-only history/schema connection, and a reviewed canonical migration replay plan. Existing integration fixtures also need the contract corrections described above before meaningful execution.

The local command wrapper's 12 process-behavior tests passed under root execution, covering unsafe targets/configuration, environment filtering, child exit codes, and signal propagation. The main CI now runs these and the 284 isolated unit tests. Mutating QA/E2E jobs refuse hosted Supabase origins before any test startup; the old automatic migration-036 step and its swallowed failure were removed. Local schema provisioning is still required; this change does not provision it or assert hosted CI has run.
