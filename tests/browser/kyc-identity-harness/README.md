# KYC identity and Creator permission browser regression

This runner bundles the actual `KycStatusCard`, Creator onboarding page, their
production UI dependencies and the production `Toaster` wrapper with esbuild,
then renders them in headless Chromium at 390 and 1440 pixels. It requires the
real CSS produced by the ordinary Next build and renders `html.dark`.

The explicit synthetic boundaries are Auth, fetch, router, PageShell, theme and
an SDK trap. There are no real accounts, providers, Supabase clients, sessions,
writes or supplier calls. Permitted browser requests are GET of the fixture
document at `http://kyc.fixture/test` and GET of `/placeholder.svg` at that exact
origin with no query string. The image is fulfilled from the real
`QA_SOURCE_ROOT/public/placeholder.svg` bytes as `image/svg+xml`; no network
request reaches a server. Every other request is aborted, recorded and fails its
case. The synthetic fetch rejects unexpected paths,
methods and origins. It intentionally ignores AbortSignal when replies are
held, so stale-response protection is exercised in the real component.

Run from the integrated source checkout, using existing dependencies and a
completed default build (do not install dependencies or copy environment files):

```bash
QA_SOURCE_ROOT=/path/to/integrated-source \
QA_DEPS_ROOT=/path/to/existing-dependencies-and-build \
QA_EVIDENCE_DIR=/tmp/kyc-identity-evidence \
node tests/browser/kyc-identity-harness/run.mjs
```

`QA_SOURCE_ROOT` supplies all product imports without fallback to another source
checkout. `QA_DEPS_ROOT` supplies installed esbuild, React and Playwright packages
and defaults to the source root. CSS is collected in sorted order from its
`.next/static` directory; `QA_CSS_FILE=/path/to/default-build.css` can instead
supply an explicitly assembled default-build CSS file. Neither command builds
Next or accesses real services. Use the same default build as the source SHA.

For an inexpensive bundle check before the central browser gate:

```bash
QA_SOURCE_ROOT=/path/to/integrated-source \
QA_DEPS_ROOT=/path/to/existing-dependencies \
QA_EVIDENCE_DIR=/tmp/kyc-identity-compile \
node tests/browser/kyc-identity-harness/run.mjs --compile-only
```

Compile-only reports `COMPILE_OK` and browser status `NOTRUN`; it does not read
build CSS, launch Chromium or claim browser acceptance.

The default run selects all **20 cases**, ten scenarios at both widths. For an
exact single-scenario retry at both widths, set:

```bash
QA_CASE_FILTER=onboarding-profile-503-keyboard-retry \
QA_SOURCE_ROOT=/path/to/integrated-source \
QA_DEPS_ROOT=/path/to/existing-dependencies-and-build \
QA_EVIDENCE_DIR=/tmp/kyc-identity-profile-retry \
node tests/browser/kyc-identity-harness/run.mjs
```

The filter matches one complete scenario name. An unknown or empty filter exits
nonzero; selected scenario names and `expectedCases` are explicit in the report.
The same selection validation applies to `--compile-only`.

Scenarios:

1. Initial onboarding profile GET 503 hides the submit form and keyboard
   activation of Retry loading profile recovers the real form.
2. Initial status GET 503 shows an error, has no fabricated Start Verification,
   and keyboard activation of Retry status recovers.
3. Approved Fan sees identity approval and no active-account claim, Studio link
   or automatic navigation.
4. Approved Creator with matching Auth user/profile owner gets the Studio href.
5. Creator profile without an owner id cannot receive a Studio link.
6. Switching owner while the previous Creator profile remains cannot expose
   Studio, even after the new owner's identity response is approved.
7. Switching owner immediately hides old approved status and Studio while the
   new response is held.
8. An old owner's pending poll returns approved after cancellation, using a
   transport that ignores abort; it cannot restore old UI or trigger a callback.
9. A same-owner pending poll fails, preserves the last known state, pauses
   polling, and recovers with manual retry and a single approved callback.
10. The real onboarding page observes submitted becoming approved without an
    active-account toast, Studio navigation or Fan Studio link. Playwright's
    browser clock advances the actual product poll and old redirect timeouts.

Assertions inspect visible text, buttons, links, keyboard focus and callback/
router effects; no internal identity helper is imported by the test.
`report.json` records integrated source HEAD, hashes of every bundled product
source and harness file, placeholder source path and SHA256, bundle hash, CSS
source/injected hashes, selected scenario names, expected case count, actual case
status, visible text, links, callback/request traces and PNG paths. Browser
launch failure is `BLOCKED`. Failed cases receive failure screenshots and the
runner continues through the remaining cases. Any non-PASS browser result exits
nonzero. Evidence is generated outside the repository.

This fixture covers client rendering and owner isolation. It does not establish
SSR, real Auth/API/DB/storage integration, vendor verification, age assurance,
Creator review, rewards, deployment or full MVP acceptance.
