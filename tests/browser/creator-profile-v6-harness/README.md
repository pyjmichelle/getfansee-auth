# Creator profile v6 scoped browser regression

Bundles the actual `/creator/[id]` page, route card, PageShell/navigation, native MediaAsset reader and alpha PaywallModal. The only substituted imports are Auth, Next router/Link, wallet lookup and skeleton metrics. HTTP replies, clipboard and identity are synthetic. Real SDK/Auth/RLS/Storage integration remains **BLOCKED**; this harness does not establish purchases, persistence, production deployment or full MVP acceptance.

`run.mjs --compile-only` compiles the real source without launching a browser. Browser mode requires generated CSS from the root validation build; it adds the newly bundled route CSS. No dependency installation or env copying is needed.

```sh
QA_SOURCE_ROOT=/workspace/getfansee-creator-profile-v6 \
QA_DEPS_ROOT=/workspace/getfansee-recovery \
QA_EVIDENCE_DIR=/tmp/creator-profile-v6-browser-evidence \
node tests/browser/creator-profile-v6-harness/run.mjs --compile-only
```

Remove `--compile-only` for the root's centralized browser validation. `QA_CSS_FILE` optionally selects the generated product CSS. Output records source SHA, actual bundled source hashes, CSS hashes and individual cases/screenshots.

Sixteen scoped cases: full behavior at 390/1440, plus layout/keyboard/navigation at 320/768. Covers Creator 404/503 recovery, post-list 503 recovery, follow and unfollow failure preserving last acknowledged state, successful follow retry, keyboard roving tabs, media-type filters, copy share, report navigation, locked media never mounting/requesting, an existing server grant, unknown price/counts and actual zero values. The actual alpha paywall must remain unavailable for in-app purchases. Existing search/tag/Creator recovery tests remain unchanged.
