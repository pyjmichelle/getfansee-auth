# Creator content library v6 scoped regression

Actual product surface: `/creator/studio/post/list`. The bundle includes the real
page, PageShell/header/navigation, StudioShell, MediaAsset and Radix deletion
confirmation. Stable Auth identities, router, HTTP transport and wallet lookup
are synthetic boundaries. There is no Supabase SDK/Auth/Storage connection and
no real persistence acceptance; those remain **BLOCKED**.

The UI uses the existing `GET /api/posts/creator` and owner-checked
`DELETE /api/posts/[id]/delete` contracts. No publishing state is inferred from
visibility: the API does not project `review_status`. No Archive, Bundle or
moderation actions are invented. Price remains integer USD cents at the API and
dollars in the UI/CSV. A known zero is retained; null/absent likes and price are
unknown. CSV escapes formula-leading user text. The upstream null-preserving
projection is a separate backend change, not a claim of this UI fixture.

Run from the integrated checkout with generated CSS from that same build:

```sh
PLAYWRIGHT_BROWSERS_PATH=/workspace/getfansee-tooling/browsers \
QA_SOURCE_ROOT="$PWD" \
QA_DEPS_ROOT=/workspace/getfansee-recovery \
QA_CSS_FILE=/path/to/integrated-built-product.css \
QA_EVIDENCE_DIR=/tmp/creator-library-v6-browser-evidence \
node tests/browser/creator-library-v6-harness/run.mjs
```

`--compile-only` validates bundling/selection without launching a browser. Exact
repeatable selectors, e.g. `--case=390/delete-cancel-keyboard-focus`, permit only
specified failed cases to rerun. Empty, duplicate or unknown selectors fail.
Default: 22 cases, nine scenarios each at 390/1440 and layout at 320/375/430/768.

Coverage: list/grid and keyboard controls; labeled search/access filters; empty
and no results; HTTP/malformed failure and retry; unknown/zero price and likes;
invalid dates; unsafe legacy media rejected without fetching; edit/view/new-post
routes; safe CSV export; delete Cancel/Escape/focus trap/return focus; HTTP failure
with a misleading success body retaining the row; in-flight duplicate/exit
protection; successful acknowledged deletion and focus fallback; obsolete owner
response isolation; fan/guest redirects without a library API call.

All browser requests are intercepted. Only the exact same-origin fixture
document and existing local fan avatar JPEG are allowed; any unknown/external
request is recorded, aborted and asserted absent. Fetch permits only the exact
library GET and the single scenario's DELETE `/api/posts/paid/delete`, with no
request body; unknown requests throw and are recorded even if caught by product
error handling. Reports preserve source SHA, actual source/bundle/CSS hashes,
per-case request/unknown/error logs and screenshots. Each run appends the newly
bundled route CSS to the supplied build CSS. Final build/CSS validation belongs
to the integrated source, not an older product build.

Implementation checkpoint: compile-only, targeted TypeScript/ESLint, and the
unchanged `creator-post-list-failure.test.ts` ten tests passed. Browser status
**BLOCKED / zero cases executed**: initial local launch lacked the browser-path
variable, then the existing Chromium binary hit sandbox `shutdown: Operation not
permitted`. The subsequent added-network permission request was canceled before
execution. No browser passes or final integrated build are claimed here. Root
will execute this module after the integrated build; the older CSS hash in the
unexecuted local report is provenance only.
