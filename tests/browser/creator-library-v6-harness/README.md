# Creator content library v6 scoped regression

Actual product surface: `/creator/studio/post/list`. The bundle includes the real
page, PageShell/header/navigation, StudioShell, MediaAsset and Radix deletion
confirmation. Stable Auth identities, router, HTTP transport and wallet lookup
are synthetic boundaries. There is no Supabase SDK/Auth/Storage connection and
no real persistence acceptance; those remain **BLOCKED**.

The library starts with `GET /api/posts/creator?paged=1` and uses the server
cursor to request older posts. The owner-projected `review_status` drives its
own filter alongside the existing access controls. Prices use USD cents in the
API and dollars in the UI and CSV. A known zero is retained. Missing prices and
likes stay unknown. CSV escapes formula-leading user text.

The review-pages scenario checks that only the first page is requested before
keyboard pagination. Review-search finds a post on the next page. Review-retry
denies a later page, verifies no partial CSV, then checks recovery and all 25
exported rows. Use `--case=390/review-pages`, `--case=390/review-search` or
`--case=390/review-retry` individually.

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
The default runs the complete scenario list at 390 and 1440 px plus layout and
receipt scenarios at 320, 375, 430 and 768 px.

Coverage: list/grid and keyboard controls; labeled search/access filters; empty
and no results; HTTP/malformed failure and retry; unknown/zero price and likes;
invalid dates; unsafe legacy media rejected without fetching; edit/view/new-post
routes; safe CSV export; delete Cancel/Escape/focus trap/return focus; HTTP failure
with a misleading success body retaining the row; in-flight duplicate/exit
protection; successful acknowledged deletion and focus fallback; obsolete owner
response isolation; fan/guest redirects without a library API call.

All browser requests are intercepted. Only the exact same-origin fixture
document and existing local fan avatar JPEG are allowed; any unknown/external
request is recorded, aborted and asserted absent. The fixture handles owner-bound page requests, individual review reads,
held editor submissions and the synthetic paid-post deletion. It records
unexpected requests even if product code catches an error. Reports preserve source SHA, actual source/bundle/CSS hashes,
per-case request/unknown/error logs and screenshots. Each run appends the newly
bundled route CSS to the supplied build CSS. Final build/CSS validation belongs
to the integrated source, not an older product build.

## Historical implementation checkpoints

Initial compile-only, targeted TypeScript/ESLint, and the
unchanged `creator-post-list-failure.test.ts` ten tests passed. Browser status
**BLOCKED / zero cases executed**: initial local launch lacked the browser-path
variable, then the existing Chromium binary hit sandbox `shutdown: Operation not
permitted`. The subsequent added-network permission request was canceled before
execution. No browser passes or final integrated build are claimed here. Root
will execute this module after the integrated build; the older CSS hash in the
unexecuted local report is provenance only.

## Responsive containment correction after independent UI review

Integration `0420f43e866377b474ffdd487a34ed8721f7be54` passed all 22 automatic
cases, but independent screenshot review found clipped content at 320–768px.
That automated PASS remains historical evidence; the combined UI assessment was
**FAIL**. The document-width assertion alone missed main's oversized intrinsic
width because PageShell already clips horizontal overflow.

The route now supplies `cl-main` with explicit `width: 100%` and `min-width: 0`.
It retains the shared maximum width and padding. This bounds the auto-margined
flex child before StudioShell's intrinsic sizing; it neither modifies shared
shells nor adds overflow hiding. Existing business behavior remains unchanged.

The existing `layout-filter-export` cases now measure the actual header/title,
Create/Export buttons, search field, view controls, filter row, cards, thumbnails
and card actions against both the viewport and **every clipping ancestor**.
Measurements include main width/offset, ancestor overflow/scrollLeft and target
rectangles, recorded in `layoutMeasurements`. Checks run in initial grid, list,
keyboard-switched grid, after export and after dialog cancellation. A document
scrollWidth check is retained as supplemental evidence only.

These six directed cases also open the real deletion dialog, record Cancel focus,
exercise a synthetic DELETE 503 without removing the post, save viewport PNGs
while the dialog is open and while its error is visible, then cancel and assert
return focus. `dialogScreenshots` records geometry, focused control and PNG names
`<width>-layout-delete-open.png` / `<width>-layout-delete-failed.png`. Existing
request/unknown/error assertions remain active. This adds visible dialog evidence
without rerunning the other business scenarios.

Run only the affected layouts after integration, using the final build CSS:

```sh
node tests/browser/creator-library-v6-harness/run.mjs \
  --case=320/layout-filter-export \
  --case=375/layout-filter-export \
  --case=390/layout-filter-export \
  --case=430/layout-filter-export \
  --case=768/layout-filter-export \
  --case=1440/layout-filter-export
```

This correction's local checks are scoped lint/type/bundle verification only.
The six new geometry-and-dialog browser executions and visual acceptance belong
to the root's directed run; no fresh browser PASS is claimed by this patch.
