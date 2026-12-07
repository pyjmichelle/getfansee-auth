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

The harness fails closed: every browser network request is intercepted, exact
same-origin document/avatar paths use explicit responses, and unrecognized
origins/paths/methods are aborted and recorded as failures. Fetch fixtures permit
only exact Creator/profile/follow/subscription-read/save-read/view-count endpoints
and methods used in these cases. Follow writes require exactly one JSON
`creatorId` field matching this creator. Unknown fetches throw and remain failure
evidence even if product error handling catches the rejection. Reports preserve
accepted and rejected requests alongside source/bundle/CSS hashes.

Use repeatable exact case selectors to rerun only failed cases:

```sh
node tests/browser/creator-profile-v6-harness/run.mjs \
  --case=390/locked-media-known-zero-unknown-price-and-existing-grant \
  --case=1440/locked-media-known-zero-unknown-price-and-existing-grant
```

No selectors runs all 16 cases. Empty, unknown or duplicate selectors fail before
browser launch; selection cannot silently run zero cases. `--compile-only` also
validates selectors and launches no browser. Layout assertions measure both width
and height of visible buttons, including the 44×44 back/share targets.

`granted-sample.webm` is a 16×16 black, silent, 0.2-second WebM (534 bytes),
generated locally with the existing ffmpeg `color` source and libvpx encoder.
Only GET of `/api/media/cccccccc-cccc-4ccc-8ccc-cccccccccccc` as a native media
resource returns this file. Its SHA256 is included in `sourceHashes`. This is a
synthetic native-decoding sample: it prevents the harness's prior blanket abort
from triggering the real MediaAsset error state before the video-src assertion.
It establishes neither Storage delivery nor SDK/grant persistence. Locked media
URLs remain outside the allowlist and fail if requested. Product MediaAsset and
its real `onError` behavior are unchanged. Default avatar GETs return the exact
existing public JPEG files; their source hashes are recorded as well.
