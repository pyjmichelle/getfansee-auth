# Isolated QA runners

## Auth identity smoke

`node scripts/qa/auth-storage-smoke.mjs` accepts only the approved isolated
`getfansee-staging` project (`cwrvrqstueecsssqwdys`) and a publishable client key.
Bind these names through the runtime's secure environment settings:

- `GETFANSEE_QA_PUBLISHABLE_KEY`
- `GETFANSEE_QA_FAN_EMAIL` and `GETFANSEE_QA_FAN_PASSWORD`
- `GETFANSEE_QA_CREATOR_EMAIL` and `GETFANSEE_QA_CREATOR_PASSWORD`

The runner does not load `.env`, create accounts, use a service key, change roles,
write SQL or move money. It checks password login, server-verified identities,
Auth email confirmation, actual profile roles and private profile isolation. It
closes only the test sessions it opened. Credentials, tokens and provider errors
are excluded from its report. An Auth confirmation timestamp does not prove email
delivery; that path needs a separate real mailbox test.

The `--storage-probe` option now returns **BLOCKED before any network request**.
Its old direct media upload/read/delete path conflicts with the private media
gateway migration. Do not reopen client Storage permissions to make that old test
pass. The replacement must test ticket → signed upload → metadata confirmation →
atomic post binding → moderation → authorized Fan gateway access → withdrawal and
subsequent access refusal. An Auth-only PASS always records this media lifecycle
as **NOT RUN**. A missing-object 404 cannot prove cross-account object isolation.

Exit codes: `0` PASS, `1` FAIL, `2` BLOCKED. A missing account binding is BLOCKED;
an unconfirmed user, wrong role or inconclusive privacy query is FAIL.

## Temporary test-account provisioning

The user authorized dedicated test identities. `provision-test-accounts.mjs`
requires the isolated project's `SUPABASE_SERVICE_ROLE_KEY`,
`GETFANSEE_QA_PROJECT_CONFIRM=cwrvrqstueecsssqwdys`, and a nonproduction runtime.
It does not load `.env` files. Its CLI performs preflight only and returns BLOCKED
without an in-process consumer; it does not export credentials. Import
`withTemporaryTestAccounts(config, consumer)` to create two fresh identities for
one controlled test process and clean up exactly their confirmed new IDs.

Both identities use reserved test addresses and remain unverified. The `creator`
scenario label does not grant an application role or KYC. No email is sent; real
mail delivery and Creator admission are NOT RUN. A consumer must close its own
sessions and remove its exact application fixtures before returning. Auth user
deletion alone does not invalidate JWTs. Unknown creation outcomes flag
`manualReviewRequired` with a run ID rather than adopting or deleting existing
accounts. Incomplete cleanup is FAIL, never success.

Run the isolated synthetic tests with
`node --test scripts/qa/provision-test-accounts.test.mjs`. Where child-process
test isolation is restricted, use `--test-isolation=none`; all assertions remain
enabled. These tests do not create real remote identities.

## Local-only process wrapper

`node scripts/qa/local-run.mjs /absolute/private/runtime-config.json -- command [args]`
accepts a mode-0600 configuration with loopback Supabase and app origins. It
refuses external origins and checked-out `.env` files, passes a narrow environment
to the child process, disables payment/test bypass switches, and forwards process
termination. Use a clean isolated worktree; never copy another worktree's env or
session files.

## Legacy scripts

`loop.sh`, session export and broad walkthrough scripts remain historical tools,
not the current acceptance gate. Review their process, target and credential
handling before use. Do not commit authenticated sessions, use shared sample
passwords, or stop unrelated servers. The active delivery scope and verification
limits are recorded in `docs/planning/sprint-current.md` and the current batch
report; running one smoke script does not accept the site or full MVP.
