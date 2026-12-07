# Cookie consent component regression

Run from the worktree without copying an environment file:

```bash
QA_DEPS_ROOT=/workspace/getfansee-m0-integration \
QA_CSS_FILE=/workspace/getfansee-visible-ui-evidence/built-product.css \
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
