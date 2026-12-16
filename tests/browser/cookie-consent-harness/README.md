# Cookie consent component regression

Run from the worktree without copying an environment file:

```bash
QA_DEPS_ROOT=/workspace/getfansee-m0-integration \
PLAYWRIGHT_BROWSERS_PATH=/workspace/getfansee-tooling/browsers \
QA_CSS_FILE=/workspace/getfansee-library-session-evidence/built-product.css \
QA_EVIDENCE_DIR=/tmp/cookie-consent-evidence \
node tests/browser/cookie-consent-harness/run.mjs
```

Uses real CookieConsent, AgeGate, shared buttons, AuthPageClient and AuthFrame. Next
links/pathname and the age audit HTTP response are synthetic; Auth service functions
throw if invoked. This is UI verification, not SDK Auth acceptance. Each isolated context starts with empty storage,
confirms the actual age gate, and then exercises the initial consent banner.
Checks opaque surface, keyboard order/focus/Escape, 44px buttons, desktop/mobile/
short-viewport scrolling, last page action reachability, and accept/decline/close
persistence on reload. It records source and generated CSS hashes. The unchanged
shared CSS may come from the prior product build; changed module CSS is bundled
directly from this checkout. No live vendor, analytics or legal policy is tested.

Keyboard focus uses actual Tab presses after mouse age confirmation, checking both
`:focus-visible` and the rendered outline. Google is the actual Auth control with
`NEXT_PUBLIC_TEST_MODE=false`; its presence and post-close click reachability are
asserted without invoking OAuth. Screenshots preserve the initial viewport and
the full Auth page after a real consent choice.

To retry only one case, append `--case=close-persistence`. Repeat this option for
several exact names. With no selectors all eight cases run; unknown, empty or
duplicate selectors fail before compilation/browser launch. Available names:
`first-visit-390`, `first-visit-desktop`, `short-viewport-scroll`,
`accept-persistence`, `decline-persistence`, `close-persistence`, `escape-persistence`,
`blocked-write-retry`. The last case blocks the first consent write and checks
the error announcement, retained keyboard focus and saved retry after reload.
Use a fresh evidence directory for each execution to preserve failures.
Each selected case records its own PASS/FAIL and closes its context before the
next case runs. Any failed case makes the final process exit with status 1.
