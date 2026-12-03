# Administrator reports browser fixture

Imports the actual reports page, its protocol helper, Radix components and generated product CSS. Only Auth, navigation, analytics, skeleton telemetry and API transport are fixtures. The transport deliberately ignores cancellation so stale response guards are exercised. Synthetic IDs and content only; this does **not** verify real Auth, RLS, database persistence, authorization or complete E2E behavior.

Run from the checkout whose source is under review:

```sh
QA_DEPS_ROOT=/workspace/getfansee-recovery \
PLAYWRIGHT_BROWSERS_PATH=/workspace/getfansee-tooling/browsers \
QA_EVIDENCE_DIR=/tmp/admin-reports-browser-evidence \
node tests/browser/admin-reports-harness/run.mjs
```

`QA_SOURCE_ROOT` defaults to the current directory. `QA_DEPS_ROOT` supplies already installed dependencies and `.next/static` product CSS; optionally select a generated stylesheet using `QA_CSS_FILE`. No installation or environment file is needed. `--compile-only` bundles the real page without launching Chromium or claiming browser acceptance.

The runner checks both 390px and 1440px widths: load error versus true empty and read retry; HTTP 202 plus `success:true` rejected while notes remain; synchronous double click suppression; committed action followed by failed refresh and read-only retry; Cancel/Escape focus restoration; successful removal fallback focus; identity switch followed by a deliberately late mutation response without a success toast. JSON evidence records source hashes, the source commit, individual results and screenshots.
