# Home neutral component browser fixture

Uses the real HomeFeedClient, PageShell, navigation, Radix portals and shared
components. Only Next navigation, Auth identity, wallet hook and service effects
are substituted; API responses are intercepted in Playwright. This verifies
rendering, responsive CSS and interactions, **not real Auth/API/SSR, persistence,
payments or deployment acceptance**.

Run from the product checkout with the existing dependency checkout:

```sh
QA_DEPS_ROOT=/workspace/getfansee-recovery node tests/browser/home-neutral-harness/run.mjs --compile-only
QA_DEPS_ROOT=/workspace/getfansee-recovery QA_CSS_FILE=/absolute/path/to/built-product.css QA_EVIDENCE_DIR=/tmp/home-neutral-evidence node tests/browser/home-neutral-harness/run.mjs
```

Browser mode requires real generated product CSS. The current source neutral CSS
is appended to that build CSS so the candidate overrides are exercised. No
replacement hand-authored layout is used. The report records hashes of both.
Compile-only does not launch a browser or claim visual acceptance.

Widths: 320/375/390/430/768/1440. Cases include persisted like and failed rollback,
follow failure/retry and Following filtering, tag empty recovery, share portal,
locked paywall, comments routing, account and nested wallet portals, feed error
retry and empty state. Screenshots and computed style/overflow evidence are
written outside the checkout. Alpha wallet rail remains disabled.

The original 18 cases remain. Six additional navigation cases supply a real
PageShell with notificationCount=3 and verify badge contrast, all visible header
button targets and desktop search dropdown styles. Eighteen identity cases drive
the real HomeFeedClient wrapper from account A to B, then release delayed A
follows/suggestions or successful/failed follow mutations. They verify B's
following list, suggestions, pending controls and local like state remain owned
by B, with no late A success/error toast. The late-read transport intentionally
ignores AbortSignal to test the active guard even when cancellation cannot stop
delivery. This does not claim an already submitted mutation was undone.

Total: 42 component cases; real service acceptance remains outside this fixture.

The same 42 cases now assert Share/Paywall/side-menu Close targets, side-menu
links, account menu items and Account Add are at least 44×44. Account balance
text/background use actual computed colors and must meet 4.5:1 contrast, with no
gradient. Snapshots wait for finite animations, fonts and naturally expiring
toasts; no UI is hidden or forced opaque for screenshots. Tip remains disabled
in this Alpha fixture, so its Cancel target is NOTRUN rather than accepted.

Target measurements wait for finite animations before reading bounding boxes,
including ancestor portal zoom transitions. Built-in Close controls are selected
by their sheet-close/dialog-close data slots, with exactly one required for each
visible portal. Other visible controls named Close (including Maybe later) are
also measured, while actual dismissal clicks explicitly target the built-in
control. The 44px threshold and all 42 cases remain unchanged.
