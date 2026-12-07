import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const fixtureSourceURL = new URL("http://kyc.fixture/test");
const viewports = [390, 1440];
const compileOnly = process.argv.includes("--compile-only");
const here = path.dirname(fileURLToPath(import.meta.url));
const source = path.resolve(process.env.QA_SOURCE_ROOT || process.cwd());
const deps = path.resolve(process.env.QA_DEPS_ROOT || source);
const evidence = path.resolve(process.env.QA_EVIDENCE_DIR || "/tmp/kyc-identity-browser-evidence");
const requireDeps = createRequire(path.join(deps, "package.json"));
const { build } = requireDeps(path.join(deps, "node_modules/.pnpm/node_modules/esbuild"));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const sourceSha = (
  await promisify(execFile)("git", ["rev-parse", "HEAD"], { cwd: source })
).stdout.trim();
await mkdir(evidence, { recursive: true });
const fixtureImports = new Set([
  "@/contexts/auth-context",
  "@/components/page-shell",
  "next/navigation",
  "next-themes",
  "@didit-protocol/sdk-web",
]);
const bundle = await build({
  entryPoints: [path.join(here, "entry.tsx")],
  bundle: true,
  write: false,
  metafile: true,
  outfile: path.join(evidence, "kyc.js"),
  platform: "browser",
  format: "iife",
  jsx: "automatic",
  target: "es2020",
  nodePaths: [path.join(deps, "node_modules")],
  define: { "process.env.NODE_ENV": '"development"' },
  plugins: [
    {
      name: "explicit-kyc-fixture-boundaries",
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path: name }) =>
          fixtureImports.has(name) ? { path: path.join(here, "boundaries.tsx") } : undefined
        );
        builder.onResolve({ filter: /^@\// }, ({ path: name }) => {
          const base = path.join(source, name.slice(2));
          const resolved = [
            base,
            `${base}.tsx`,
            `${base}.ts`,
            `${base}.js`,
            path.join(base, "index.tsx"),
            path.join(base, "index.ts"),
          ].find((candidate) => existsSync(candidate) && path.extname(candidate));
          assert(resolved, `Missing product source: ${name}`);
          return { path: resolved };
        });
      },
    },
  ],
});
const script = bundle.outputFiles.find((file) => file.path.endsWith(".js")).text;
assert(!/\bprocess\.env(?:\.|\[)/.test(script), "Unexpected client environment reference");
const productFiles = [
  "components/kyc/kyc-status-card.tsx",
  "app/creator/onboarding/page.tsx",
  "components/ui/sonner.tsx",
];
for (const file of productFiles) {
  assert(
    Object.keys(bundle.metafile.inputs).some(
      (input) => path.resolve(input) === path.join(source, file)
    ),
    `Real product component missing: ${file}`
  );
}
assert(
  !Object.keys(bundle.metafile.inputs).some((input) =>
    /node_modules.*(?:supabase|didit-protocol)/.test(input)
  ),
  "Real service or verification SDK must not enter the fixture bundle"
);
const productInputs = Object.keys(bundle.metafile.inputs)
  .map((input) => path.resolve(input))
  .filter(
    (input) =>
      input.startsWith(`${source}/`) &&
      !input.includes("/node_modules/") &&
      !input.includes("/tests/")
  );
const placeholderSourcePath = path.join(source, "public/placeholder.svg");
const placeholder = await readFile(placeholderSourcePath);
const report = {
  status: "NOTRUN",
  browserStatus: "NOTRUN",
  sourceSha,
  expectedCases: 20,
  fixtureSourceURL: fixtureSourceURL.href,
  staticAssets: {
    "/placeholder.svg": { sourcePath: placeholderSourcePath, sha256: sha(placeholder) },
  },
  scope:
    "Real KycStatusCard, onboarding page and production Toaster; synthetic Auth/fetch/router/PageShell/theme and SDK trap. No real service, SDK, supplier, account, persistence or Creator provisioning acceptance.",
  sourceHashes: Object.fromEntries(
    await Promise.all(
      productInputs.map(async (file) => [path.relative(source, file), sha(await readFile(file))])
    )
  ),
  harnessHashes: Object.fromEntries(
    await Promise.all(
      ["entry.tsx", "boundaries.tsx", "run.mjs"].map(async (file) => [
        file,
        sha(await readFile(path.join(here, file))),
      ])
    )
  ),
  bundleSha256: sha(script),
  cases: [],
  unexpectedRequests: [],
};
const reportFile = path.join(evidence, "report.json");
const save = () => writeFile(reportFile, JSON.stringify(report, null, 2));
async function cssFiles(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await cssFiles(full)));
    else if (entry.name.endsWith(".css")) files.push(full);
  }
  return files.sort();
}
const { chromium, expect } = requireDeps("@playwright/test");
const reply = (status, extra = {}) => ({
  body: {
    success: true,
    status,
    canStart: status === "not_started",
    canRetry: false,
    canContinue: false,
    sessionId: null,
    verificationUrl: null,
    decidedAt: null,
  },
  ...extra,
});
const unavailable = { status: 503, body: { error: "FIXTURE_UNAVAILABLE" } };
const verified = (page) => page.getByText("Verified", { exact: true });
const reviewed = (page) => page.getByText("Under Review", { exact: true });
const studio = (page) => page.getByRole("link", { name: "Open Creator Studio", exact: true });
const retry = (page) => page.getByRole("button", { name: "Retry status", exact: true });
const release = async (page, name) => {
  await expect
    .poll(() => page.evaluate((name) => Boolean(window.kycFixture.releases[name]), name))
    .toBe(true);
  await page.evaluate((name) => window.kycFixture.releases[name](), name);
};
const noActivation = async (page) => {
  await expect(page.getByText(/creator account is now active/i)).toHaveCount(0);
  assert.deepEqual(await page.evaluate(() => window.kycFixture.routes), []);
};
const cases = [
  [
    "onboarding-profile-503-keyboard-retry",
    { onboarding: true, profileReplies: [unavailable], replies: [reply("not_started")] },
    async (page) => {
      const profileRetry = page.getByRole("button", { name: "Retry loading profile", exact: true });
      await expect(profileRetry).toBeVisible();
      await expect(page.getByRole("alert")).toHaveText("Failed to load profile");
      await expect(page.locator("form")).toHaveCount(0);
      await page.clock.runFor(20000);
      assert.equal(await page.evaluate(() => window.kycFixture.requests.length), 1);
      await expect(page.getByRole("button", { name: "Next", exact: true })).toHaveCount(0);
      await expect(page.getByLabel("Display Name", { exact: false })).toHaveCount(0);
      await profileRetry.focus();
      await expect(profileRetry).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.getByLabel("Display Name", { exact: false })).toHaveValue("Fixture owner");
      await expect(page.getByRole("button", { name: "Next", exact: true })).toBeVisible();
      await expect(profileRetry).toHaveCount(0);
      assert.equal(
        await page.evaluate(
          () =>
            window.kycFixture.requests.filter((request) => request.path === "/api/profile").length
        ),
        2
      );
      await noActivation(page);
    },
  ],
  [
    "initial-503-keyboard-retry",
    { replies: [unavailable, reply("approved")] },
    async (page) => {
      await expect(page.getByRole("alert")).toContainText(
        "Unable to load identity verification status. Please retry."
      );
      await expect(page.getByRole("button", { name: /start verification/i })).toHaveCount(0);
      await expect(verified(page)).toHaveCount(0);
      await retry(page).focus();
      await expect(retry(page)).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(verified(page)).toBeVisible();
      await expect(page.getByRole("alert")).toHaveCount(0);
      await expect(studio(page)).toHaveCount(0);
      await noActivation(page);
    },
  ],
  [
    "approved-fan-no-access",
    { replies: [reply("approved")] },
    async (page) => {
      await expect(verified(page)).toBeVisible();
      await expect(
        page.getByText("Identity approval does not grant Creator access.", { exact: false })
      ).toBeVisible();
      await expect(studio(page)).toHaveCount(0);
      await page.clock.runFor(8000);
      await noActivation(page);
      assert.equal(await page.evaluate(() => window.kycFixture.requests.length), 1);
    },
  ],
  [
    "approved-owner-creator-studio",
    { creator: true, replies: [reply("approved")] },
    async (page) => {
      await expect(verified(page)).toBeVisible();
      await expect(studio(page)).toHaveAttribute("href", "/creator/studio");
      await noActivation(page);
    },
  ],
  [
    "creator-profile-missing-owner-id",
    { creator: true, profileId: null, replies: [reply("approved")] },
    async (page) => {
      await expect(verified(page)).toBeVisible();
      await expect(studio(page)).toHaveCount(0);
      await noActivation(page);
    },
  ],
  [
    "owner-switch-stale-creator-profile",
    {
      creator: true,
      profileId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      replies: [reply("approved"), reply("approved", { hold: "stale-profile" })],
    },
    async (page) => {
      await expect(studio(page)).toBeVisible();
      await page.evaluate(() => window.kycFixture.switchOwner("creator"));
      await expect(studio(page)).toHaveCount(0);
      await release(page, "stale-profile");
      await expect(verified(page)).toBeVisible();
      await expect(studio(page)).toHaveCount(0);
      await noActivation(page);
    },
  ],
  [
    "owner-switch-hides-approved",
    { creator: true, replies: [reply("approved"), reply("not_started", { hold: "new-owner" })] },
    async (page) => {
      await expect(studio(page)).toBeVisible();
      await page.evaluate(() => window.kycFixture.switchOwner());
      await expect(verified(page)).toHaveCount(0);
      await expect(studio(page)).toHaveCount(0);
      await release(page, "new-owner");
      await expect(page.getByRole("button", { name: /start verification/i })).toBeVisible();
      assert.deepEqual(await page.evaluate(() => window.kycFixture.callbacks), []);
      await noActivation(page);
    },
  ],
  [
    "owner-switch-discards-late-approved",
    {
      replies: [reply("submitted"), reply("approved", { hold: "old-owner" }), reply("not_started")],
    },
    async (page) => {
      await expect(reviewed(page)).toBeVisible();
      await page.clock.runFor(5100);
      await expect
        .poll(() => page.evaluate(() => Boolean(window.kycFixture.releases["old-owner"])))
        .toBe(true);
      await page.evaluate(() => window.kycFixture.switchOwner());
      await expect(page.getByRole("button", { name: /start verification/i })).toBeVisible();
      await release(page, "old-owner");
      await page.clock.runFor(100);
      await expect(verified(page)).toHaveCount(0);
      await expect(studio(page)).toHaveCount(0);
      assert.deepEqual(await page.evaluate(() => window.kycFixture.callbacks), []);
      assert.equal(await page.evaluate(() => window.kycFixture.requests[1].aborted), true);
      await noActivation(page);
    },
  ],
  [
    "pending-poll-failure-manual-recovery",
    { replies: [reply("submitted"), unavailable, reply("approved")] },
    async (page) => {
      await expect(reviewed(page)).toBeVisible();
      await page.clock.runFor(5100);
      await expect(page.getByRole("alert")).toContainText(
        "Unable to load identity verification status."
      );
      await expect(reviewed(page)).toBeVisible();
      await expect(
        page.getByText("Showing the last successfully loaded status.", { exact: true })
      ).toBeVisible();
      await page.clock.runFor(10000);
      assert.equal(
        await page.evaluate(() => window.kycFixture.requests.length),
        2,
        "Failed polling must pause until manual retry"
      );
      await retry(page).click();
      await expect(verified(page)).toBeVisible();
      await expect(page.getByRole("alert")).toHaveCount(0);
      assert.deepEqual(
        await page.evaluate(() => window.kycFixture.callbacks.map(({ status }) => status)),
        ["approved"]
      );
      await noActivation(page);
    },
  ],
  [
    "onboarding-approval-no-activation",
    { onboarding: true, replies: [reply("submitted"), reply("submitted"), reply("approved")] },
    async (page) => {
      await expect(page.getByTestId("onboarding-ready")).toBeVisible();
      await expect(reviewed(page)).toBeVisible();
      await page.clock.runFor(5100);
      await expect(verified(page)).toBeVisible();
      await page.clock.runFor(3000);
      await expect(studio(page)).toHaveCount(0);
      await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
      await noActivation(page);
    },
  ],
];
const caseFilter = process.env.QA_CASE_FILTER;
assert(
  caseFilter === undefined || (caseFilter.length > 0 && cases.some(([name]) => name === caseFilter)),
  `Unknown or empty QA_CASE_FILTER: ${JSON.stringify(caseFilter)}`
);
const selectedCases = cases.filter(([name]) => caseFilter === undefined || name === caseFilter);
assert(selectedCases.length > 0, "At least one scenario must be selected");
report.selectedCaseNames = selectedCases.map(([name]) => name);
report.expectedCases = selectedCases.length * viewports.length;
await writeFile(path.join(evidence, "kyc.js"), script);
await save();
if (compileOnly) {
  console.log(
    JSON.stringify({
      status: "COMPILE_OK",
      browserStatus: "NOTRUN",
      sourceSha,
      expectedCases: report.expectedCases,
      reportFile,
    })
  );
  process.exit(0);
}
const styles = process.env.QA_CSS_FILE
  ? [path.resolve(process.env.QA_CSS_FILE)]
  : await cssFiles(path.join(deps, ".next/static"));
assert(styles.length, "Default build CSS is required via QA_CSS_FILE or QA_DEPS_ROOT/.next/static");
const contents = await Promise.all(styles.map((file) => readFile(file, "utf8")));
const css =
  contents.join("\n") +
  "\n" +
  bundle.outputFiles
    .filter((file) => file.path.endsWith(".css"))
    .map((file) => file.text)
    .join("\n");
report.cssSourceHashes = Object.fromEntries(
  styles.map((file, index) => [file, sha(contents[index])])
);
report.injectedCssSha256 = sha(css);
await writeFile(path.join(evidence, "kyc.css"), css);
await save();
let browser;
try {
  browser = await chromium.launch({ headless: true });
  for (const width of viewports)
    for (const [name, config, run] of selectedCases) {
      const page = await browser.newPage({ viewport: { width, height: 1000 } });
      const errors = [],
        unexpected = [];
      const record = { width, name, status: "RUNNING" };
      report.cases.push(record);
      page.on("pageerror", (error) => errors.push(String(error)));
      await page.clock.install();
      await page.addInitScript((config) => {
        window.kycConfig = config;
      }, config);
      // Every actual request is trapped; permitted resources are fulfilled from local bytes.
      await page.route("**/*", (route) => {
        if (
          route.request().url() === fixtureSourceURL.href &&
          route.request().method() === "GET" &&
          route.request().isNavigationRequest() &&
          route.request().resourceType() === "document"
        ) {
          return route.fulfill({
            contentType: "text/html",
            body: '<!doctype html><html class="dark" lang="en"><body><div id="root"></div></body></html>',
          });
        }
        const requestURL = new URL(route.request().url());
        if (
          requestURL.origin === fixtureSourceURL.origin &&
          route.request().method() === "GET" &&
          requestURL.pathname === "/placeholder.svg" &&
          requestURL.search === ""
        ) {
          return route.fulfill({ contentType: "image/svg+xml", body: placeholder });
        }
        unexpected.push(route.request().url());
        return route.abort();
      });
      try {
        await page.goto(fixtureSourceURL.href);
        await page.addStyleTag({ content: css });
        await page.addScriptTag({ content: script });
        await run(page);
        const fixture = await page.evaluate(() => ({
          requests: window.kycFixture.requests,
          callbacks: window.kycFixture.callbacks,
          routes: window.kycFixture.routes,
          unexpected: window.kycFixture.unexpected,
          sdkCalls: window.kycFixture.sdkCalls,
        }));
        Object.assign(record, fixture, {
          pageErrors: errors,
          unexpectedRequests: unexpected,
          text: await page.locator("body").innerText(),
          links: await page
            .getByRole("link")
            .evaluateAll((links) =>
              links.map((link) => ({ text: link.textContent, href: link.getAttribute("href") }))
            ),
        });
        assert.deepEqual(errors, [], "Browser errors");
        assert.deepEqual(unexpected, [], "Unexpected actual network requests");
        assert.deepEqual(fixture.unexpected, [], "Unexpected fixture transport calls");
        assert.equal(fixture.sdkCalls, 0, "No real or synthetic SDK invocation expected");
        record.screenshot = `${width}-${name}.png`;
        await page.screenshot({ path: path.join(evidence, record.screenshot), fullPage: true });
        record.status = "PASS";
      } catch (error) {
        record.status = "FAIL";
        record.error = String(error);
        record.pageErrors = errors;
        record.unexpectedRequests = unexpected;
        Object.assign(
          record,
          await page.evaluate(() => ({
            text: document.body.innerText,
            links: [...document.querySelectorAll("a")].map((link) => ({
              text: link.textContent,
              href: link.getAttribute("href"),
            })),
            requests: window.kycFixture?.requests,
            callbacks: window.kycFixture?.callbacks,
            routes: window.kycFixture?.routes,
            unexpected: window.kycFixture?.unexpected,
            sdkCalls: window.kycFixture?.sdkCalls,
          }))
        );
        record.screenshot = `${width}-${name}-FAIL.png`;
        await page.screenshot({ path: path.join(evidence, record.screenshot), fullPage: true });
      } finally {
        report.unexpectedRequests.push(...unexpected);
        await page.close();
        await save();
      }
    }
  report.status =
    report.cases.length === report.expectedCases &&
    report.cases.every((test) => test.status === "PASS")
      ? "PASS"
      : "FAIL";
  report.browserStatus = report.status;
} catch (error) {
  report.status = "BLOCKED";
  report.browserStatus = "BLOCKED";
  report.error = String(error);
} finally {
  await browser?.close();
  await save();
}
console.log(
  JSON.stringify({
    status: report.status,
    sourceSha,
    cases: report.cases.length,
    expectedCases: report.expectedCases,
    reportFile,
  })
);
if (report.status !== "PASS") process.exitCode = 1;
