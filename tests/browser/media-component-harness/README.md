# Media browser component harness

**Scope: browser component test, API + SDK transport fixtures.** This renders the current product `MultiMediaUpload`, `MediaAsset`, `MediaDisplay`, real `Button`, ReactDOM state, Sonner Toaster and generated product CSS. It is not a full Next page, SSR, authenticated Creator/Fan, real Storage or persistent post acceptance test. Secure real account bindings remain unavailable.

Only `lib/supabase-browser` is replaced at the bundle boundary with an explicitly named upload transport fixture. Real `lib/storage.ts` still issues ticket, completion and DELETE HTTP requests from Chromium. Playwright intercepts those requests and the SDK fixture byte transfer; all unexpected requests and external hosts are blocked and fail assertions. The intercepted `http://media-components.invalid/__qa_media_components` document is test-only, never a product route. All media is a synthetic one-pixel PNG; no credentials, environment files, sessions, customer data, production objects or real backend are used.

## Execution

No install, package change, product config change, dev server or node_modules symlink is needed. Existing esbuild and Playwright 1.57 dependencies come from the integration checkout; the runner resolves transitive esbuild in its pnpm dependency tree.

```bash
cd /workspace/getfansee-m2-media-browser
node tests/browser/media-component-harness/run.mjs --compile-only
PLAYWRIGHT_BROWSERS_PATH=/workspace/getfansee-tooling/browsers \
  QA_EXECUTOR=root-networkextra \
  node tests/browser/media-component-harness/run.mjs
```

Product imports and source hashes resolve from the current working directory, so invoking this runner from the final integration root tests that checkout's latest components and `lib/storage.ts`. `QA_SOURCE_ROOT` can explicitly override that source root. Optional overrides: `QA_DEPS_ROOT` (default `/workspace/getfansee-m0-integration`), `QA_CSS_FILE` (one existing generated CSS file), `QA_EVIDENCE_DIR` (default `/workspace/getfansee-m2-evidence/media-components`). By default the runner reads all CSS under the integration `.next/static`; it records those exact paths. A current product build with media utility classes is required: the runner checks actual visible button geometry and does not add substitute CSS to make it pass.

The report starts at `NOTRUN`; compile-only never claims browser success. Browser runs report each case independently and exit nonzero on failures. Read `report.json`, screenshots and HTML DOM captures together. A compile-only run rewrites the report to `NOTRUN`; use a separate evidence directory if retaining a previous browser run.

## Cases (each at 390 and 1440 CSS pixels)

1. Keyboard file chooser and empty cancellation; completion failure leaves no draft files and cancels ticket; retry remains busy with no callback before completion; success preserves full `uploadId` metadata and excludes provider token.
2. Keyboard remove; failed DELETE preserves the pending draft and callback count; click retry removes only after success.
3. Locked `MediaDisplay` creates no media elements or media requests; keyboard unlock invokes only the parent callback.
4. Real native image 404 displays unavailable; keyboard retry fetches the same gateway and decodes synthetic PNG.
5. Empty attachments and legacy external URL show explicit absence/unavailable, with no example image or fallback request.
6. Eleven small PNGs reject before transport; ten complete sequentially, publish one parent state update and disable further selection.
7. Invalid MIME rejects before transport and leaves selection enabled.
8. A failed non-interactive gateway asset can switch to a new source and load without stale failure state.

Visible upload/remove/retry/unlock buttons are measured at least 44 × 44 px where present. Cases also reject horizontal overflow, browser page errors, and unexpected network requests. Screenshots/HTML preserve intermediate completion/DELETE/gateway failure and pending-completion states as well as final outcomes. This does not test large object transfer, real MIME sniffing, video playback, gateway authorization, post publication or persistence; backend/unit and secure dual-account browser evidence are separate gates.

## Evidence and executor chain

Author: delegated media browser harness agent, isolated branch `test/m2-media-component-browser`, base `e1641bc`. Author's local check: offline bundle compile only. Browser execution: root must run the command above in the environment permitting Chromium and name the executor through `QA_EXECUTOR`. Independent UI review: separate reviewer must inspect the screenshots and DOM and report findings; `reviewer` remains `NOTRUN` until that review occurs. No author assertion upgrades browser or independent review status.

`report.json` records Git HEAD, SHA256 of imported product source files, Playwright version, CSS paths, executor, per-case requests, successful SDK byte counts and parent state (or failure stack). The harness deliberately makes no full-site or authenticated acceptance claim.
