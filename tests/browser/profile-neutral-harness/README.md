# Neutral Settings browser harness

Renders the real `/me` React page, PageShell, navigation and controls with real generated product CSS plus imported neutral/Settings CSS. Auth identity, API responses, avatar upload, wallet balance and routing are explicit synthetic fixtures. This is **not** real Auth, Storage, RLS or persistence acceptance.

Run from a complete checkout with dependencies and generated CSS:

```sh
node tests/browser/profile-neutral-harness/run.mjs
```

For a sparse worktree, set `QA_DEPS_ROOT` and optionally `QA_SHARED_ROOT` to the dependency checkout. Alias resolution prefers the source worktree; shared fallback must match its merged foundation. `QA_CSS_FILE` can select a generated product stylesheet; `QA_EVIDENCE_DIR` selects report and screenshot output. `--compile-only` verifies bundling and records browser status NOTRUN.

The bundle explicitly sets public test and crypto top-up flags to `"false"`; server-only `ALPHA_PHASE` and `PLAYWRIGHT_TEST_MODE` are `undefined`, as in the Next client. Analytics configuration is absent in the fixtures. Unresolved `process.env` references fail compilation rather than receiving a global process shim. Evidence retains the exact injected `profile.js` and `profile.css`, bundle and CSS hashes, explicit environment definitions, and full browser exception stacks.

Eleven scenarios run at 390/1440px: profile read failure/retry, save failure/retry/busy state, avatar acknowledgement, saved loading/error/retry/empty/list, Saved cache hiding on account switch, rejection of the old account's late Saved response even when transport ignores abort, password validation/request, Fan KYC redirect, Creator account permissions, cross-owner late-save rejection, and keyboard/focus/layout/logout. Layout additionally runs at 320/375/430/768px, for 26 runs total. Reports retain source hashes and the actual source HEAD.
