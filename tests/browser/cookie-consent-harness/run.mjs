import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const source = process.cwd();
const here = path.dirname(fileURLToPath(import.meta.url));
const cases = [
  ["withdraw-retry", 390, 900],
  ["first-visit-390", 390, 900],
  ["first-visit-desktop", 1440, 900],
  ["short-viewport-scroll", 320, 300],
  ["accept-persistence", 390, 900, "Accept All"],
  ["decline-persistence", 390, 900, "Decline"],
  ["close-persistence", 390, 900, "Decline cookies and close"],
  ["blocked-write-retry", 390, 900, "Decline"],
  ["escape-persistence", 390, 900, "Escape"],
];
const args = process.argv.slice(2);
assert(
  args.every((arg) => arg.startsWith("--case=")),
  "Use --case=<exact-case-name>"
);
const requested = args.map((arg) => arg.slice(7));
assert.equal(new Set(requested).size, requested.length, "Duplicate case selector");
for (const name of requested) {
  assert(
    cases.some(([available]) => available === name),
    `Unknown case: ${JSON.stringify(name)}`
  );
}
const selectedCases = requested.length ? cases.filter(([name]) => requested.includes(name)) : cases;
const deps = path.resolve(process.env.QA_DEPS_ROOT || source);
const evidence = path.resolve(process.env.QA_EVIDENCE_DIR || "/tmp/cookie-consent-evidence");
assert(process.env.QA_CSS_FILE, "QA_CSS_FILE must name unchanged generated product CSS");
const requireDeps = createRequire(path.join(deps, "package.json"));
const { build } = requireDeps(path.join(deps, "node_modules/.pnpm/node_modules/esbuild"));
const { chromium, expect } = requireDeps("@playwright/test");
await mkdir(evidence, { recursive: true });
const bundle = await build({
  entryPoints: [path.join(here, "entry.tsx")],
  bundle: true,
  write: false,
  outfile: path.join(evidence, "cookie.js"),
  platform: "browser",
  format: "iife",
  jsx: "automatic",
  nodePaths: [path.join(deps, "node_modules")],
  define: {
    "process.env.NODE_ENV": '"development"',
    "process.env.NEXT_PUBLIC_TEST_MODE": '"false"',
    "process.env.NEXT_PUBLIC_POSTHOG_KEY": "undefined",
    "process.env.NEXT_PUBLIC_POSTHOG_HOST": "undefined",
    "process.env.PLAYWRIGHT_TEST_MODE": "undefined",
  },
  plugins: [
    {
      name: "only-next-navigation-boundaries",
      setup(builder) {
        builder.onResolve({ filter: /^next\/(link|navigation)$/ }, () => ({
          path: path.join(here, "boundaries.tsx"),
        }));
        builder.onResolve({ filter: /^@\/lib\/(auth|supabase-browser)$/ }, () => ({
          path: path.join(here, "boundaries.tsx"),
        }));
        builder.onResolve({ filter: /^@\// }, ({ path: name }) => {
          const base = path.join(source, name.slice(2));
          const resolved = [base, `${base}.tsx`, `${base}.ts`].find((candidate) =>
            existsSync(candidate)
          );
          assert(resolved, `Cannot resolve ${name}`);
          return { path: resolved };
        });
      },
    },
  ],
});
const script = bundle.outputFiles.find((file) => file.path.endsWith(".js")).text;
const css =
  (await readFile(process.env.QA_CSS_FILE, "utf8")) +
  "\n" +
  (await readFile(path.join(source, "app/auth/auth-v6.css"), "utf8")) +
  "\n" +
  bundle.outputFiles
    .filter((file) => file.path.endsWith(".css"))
    .map((file) => file.text)
    .join("\n");
const hash = (value) => createHash("sha256").update(value).digest("hex");
const report = {
  status: "NOTRUN",
  scope:
    "Real CookieConsent/AgeGate/AuthPageClient/AuthFrame; fail-closed Auth service fixtures; synthetic age audit HTTP response. No preset age or consent; no real Auth/analytics acceptance.",
  executionSha: (
    await promisify(execFile)("git", ["rev-parse", "HEAD"], { encoding: "utf8" })
  ).stdout.trim(),
  sourceHashes: {},
  generatedCssFile: process.env.QA_CSS_FILE,
  generatedCssSha256: hash(await readFile(process.env.QA_CSS_FILE)),
  bundleSha256: hash(script),
  cssSha256: hash(css),
  selectedCases: selectedCases.map(([name]) => name),
  cases: [],
};
for (const file of [
  "lib/cookie-consent.ts",
  "components/cookie-consent.tsx",
  "components/cookie-consent.module.css",
  "components/age-gate.tsx",
  "components/age-gate.css",
  "app/auth/AuthFrame.tsx",
  "app/auth/AuthPageClient.tsx",
  "app/auth/auth-v6.css",
  "tests/browser/cookie-consent-harness/run.mjs",
  "tests/browser/cookie-consent-harness/entry.tsx",
  "tests/browser/cookie-consent-harness/boundaries.tsx",
]) {
  report.sourceHashes[file] = hash(await readFile(path.join(source, file)));
}
await writeFile(path.join(evidence, "cookie.js"), script);
await writeFile(path.join(evidence, "cookie.css"), css);
const browser = await chromium.launch({ headless: true });
const key = "getfansee_cookie_consent";
try {
  for (const [name, width, height, action] of selectedCases) {
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin === "http://cookie.fixture" && url.pathname === "/auth") {
        return route.fulfill({
          contentType: "text/html",
          body: '<!doctype html><html lang="en" class="dark"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div></body></html>',
        });
      }
      if (
        url.origin === "http://cookie.fixture" &&
        url.pathname === "/api/age-verify" &&
        route.request().method() === "POST"
      ) {
        return route.fulfill({ contentType: "application/json", body: '{"ok":true}' });
      }
      errors.push(`Unexpected request ${route.request().url()}`);
      return route.abort();
    });
    async function mount() {
      await page.goto("http://cookie.fixture/auth");
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: script });
    }
    try {
      if (name === "withdraw-retry") {
        await page.goto("http://cookie.fixture/auth#preferences");
        await page.evaluate((key) => {
          localStorage.setItem(key, "accepted");
          const original = Storage.prototype.setItem;
          Storage.prototype.setItem = function (k, v) {
            if (k === key) {
              Storage.prototype.setItem = original;
              throw new Error("blocked");
            }
            return original.call(this, k, v);
          };
        }, key);
        await page.addStyleTag({ content: css });
        await page.addScriptTag({ content: script });
        await page.getByRole("button", { name: "Withdraw consent" }).focus({ timeout: 5000 });
        await page.keyboard.press("Enter");
        await expect(page.getByRole("status")).toContainText("Analytics are off in this tab");
        await expect(
          page.getByRole("button", { name: "Retry keeping analytics off" })
        ).toBeFocused();
        await page.screenshot({ path: path.join(evidence, name + "-error.png") });
        await page.keyboard.press("Enter");
        await expect(page.getByRole("status")).toHaveText("Optional analytics off.");
        assert.equal(await page.evaluate((key) => localStorage.getItem(key), key), "declined");
        assert.deepEqual(errors, []);
        report.cases.push({ name, width, height, status: "PASS" });
        continue;
      }
      await mount();
      const banner = page.getByRole("dialog", { name: "Cookie consent", exact: true });
      await expect(
        page.getByRole("dialog", { name: "Age verification", exact: true })
      ).toBeVisible();
      await expect(banner).toHaveCount(0);
      assert.equal(await page.evaluate((key) => localStorage.getItem(key), key), null);
      const gate = page.getByRole("dialog", { name: "Age verification", exact: true });
      await expect(gate).toHaveCSS("background-color", "rgb(24, 24, 27)");
      assert.equal(
        await gate.evaluate((el) => getComputedStyle(el, "::backdrop").backgroundColor),
        "rgb(9, 9, 11)"
      );
      await expect(page.getByTestId("age-gate-yes")).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(gate.getByRole("button", { name: /^Exit/ })).toBeFocused();
      await page.keyboard.press("Tab");
      const terms = gate.getByRole("link", { name: "Terms of Service" });
      await expect(terms).toBeFocused();
      await expect(terms).toBeInViewport();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Escape");
      await expect(gate).toBeVisible();
      assert(await gate.evaluate((el) => el.matches(":modal") && el.scrollWidth <= el.clientWidth));
      await page.screenshot({ path: path.join(evidence, name + "-age.png") });
      await page.getByTestId("age-gate-yes").click();
      await expect(banner).toBeVisible();
      await expect(banner).toHaveAttribute("aria-modal", "false");
      await expect(banner).toHaveCSS("background-color", "rgb(24, 24, 27)");
      // The real Auth control must render with production test mode false. It
      // may be visually covered by this nonmodal banner until page scroll/close.
      const google = page.getByTestId("auth-google-button-signup");
      await expect(google).toHaveCount(1);
      await expect(google).toBeVisible();
      await page.screenshot({
        path: path.join(evidence, `${name}-first-visit.png`),
        fullPage: false,
      });
      assert.equal(await page.evaluate((key) => localStorage.getItem(key), key), null);
      for (const button of await banner.getByRole("button").all()) {
        const box = await button.boundingBox();
        assert(box.width >= 44 && box.height >= 44, JSON.stringify(box));
      }
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const close = banner.getByRole("button", { name: "Decline cookies and close" });
      async function tabToClose() {
        // Real keyboard traversal establishes :focus-visible after the mouse
        // age confirmation; programmatic .focus() does not change modality.
        for (let step = 0; step < 40; step++) {
          await page.keyboard.press("Tab");
          if (await close.evaluate((el) => el === document.activeElement)) break;
        }
        await expect(close).toBeFocused();
        assert(await close.evaluate((el) => el.matches(":focus-visible")));
        await expect(close).toHaveCSS("outline-style", "solid");
      }
      await tabToClose();
      await expect(close).toBeFocused();
      await expect(close).toHaveCSS("outline-style", "solid");
      await page.keyboard.press("Tab");
      await expect(banner.getByRole("link", { name: "Privacy Policy" })).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(banner.getByRole("button", { name: "Accept All", exact: true })).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(banner.getByRole("button", { name: "Decline", exact: true })).toBeFocused();
      if (height === 300) {
        assert(await banner.evaluate((el) => el.scrollHeight > el.clientHeight));
        const target = await banner
          .getByRole("button", { name: "Decline", exact: true })
          .boundingBox();
        assert(target.y >= 0 && target.y + target.height <= height);
      } else {
        // Last page action can scroll above the still-visible banner.
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        const help = await page.getByRole("link", { name: "Help", exact: true }).boundingBox();
        const panel = await banner.boundingBox();
        assert(help.y >= 0 && help.y + help.height <= panel.y, JSON.stringify({ help, panel }));
        await page.getByRole("link", { name: "Help", exact: true }).click({ trial: true });
      }
      await page.screenshot({ path: path.join(evidence, `${name}-open.png`), fullPage: true });
      if (action) {
        if (name === "blocked-write-retry") {
          await page.evaluate((key) => {
            const original = Storage.prototype.setItem;
            Storage.prototype.setItem = function (name, value) {
              if (this === localStorage && name === key) {
                Storage.prototype.setItem = original;
                throw new DOMException("Storage full", "QuotaExceededError");
              }
              original.call(this, name, value);
            };
          }, key);
          await page.keyboard.press("Shift+Tab");
          const accept = banner.getByRole("button", { name: "Accept All", exact: true });
          await expect(accept).toBeFocused();
          await page.keyboard.press("Enter");
          const alert = banner.getByRole("alert");
          await expect(alert).toBeVisible();
          await expect(alert).toContainText("Analytics are off in this tab");
          await expect(accept).toBeFocused();
          await expect(accept).toHaveCSS("outline-style", "solid");
          assert.equal(await page.evaluate((key) => localStorage.getItem(key), key), null);
          await page.screenshot({ path: path.join(evidence, `${name}-error.png`) });
          await page.keyboard.press("Tab");
          await expect(banner.getByRole("button", { name: action, exact: true })).toBeFocused();
          await page.keyboard.press("Enter");
        } else if (action === "Escape") {
          await tabToClose();
          await page.keyboard.press("Escape");
        } else {
          await banner.getByRole("button", { name: action, exact: true }).click();
        }
        await expect(banner).toHaveCount(0);
        await page.evaluate(() => window.scrollTo(0, 0));
        await expect(page.getByTestId("auth-email")).toBeVisible();
        await google.scrollIntoViewIfNeeded();
        await expect(google).toBeVisible();
        await google.click({ trial: true });
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: path.join(evidence, `${name}-closed.png`), fullPage: true });
        if (name === "decline-persistence") {
          const checkbox = page.getByTestId("auth-age-checkbox");
          const mark = checkbox.locator('[data-slot="checkbox-mark"]');
          const label = page.locator('label[for="age-confirm"]');
          for (const w of [320, 375, 390, 430, 768, 1440]) {
            await page.setViewportSize({ width: w, height });
            await expect(checkbox).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
            await expect(mark).toHaveCSS("width", "20px");
            await expect(mark).toHaveCSS("height", "20px");
            await expect(label).toHaveCSS("font-size", "14px");
            await expect(page.getByTestId("auth-email")).toHaveCSS("font-size", "16px");
            const box = await checkbox.boundingBox();
            assert(box.x >= 0 && box.width >= 44 && box.height >= 44);
            assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
            await checkbox.focus();
            await page.keyboard.press("Space");
            await expect(checkbox).toBeChecked();
            await expect(mark).toHaveCSS("outline-style", "solid");
            await page.screenshot({ path: path.join(evidence, `signup-${w}.png`), fullPage: true });
            await label.click({ position: { x: 5, y: 10 } });
            await expect(checkbox).not.toBeChecked();
          }
          await page.setViewportSize({ width, height });
        }
        const expected = action === "Accept All" ? "accepted" : "declined";
        assert.equal(await page.evaluate((key) => localStorage.getItem(key), key), expected);
        // Spacer is removed with the banner; no body style mutation survives.
        assert.equal(await page.locator("#root > div[aria-hidden=true]").count(), 0);
        assert.equal(await page.locator("body").getAttribute("style"), null);
        await mount();
        await expect(banner).toHaveCount(0);
        await expect(page.getByRole("dialog", { name: "Age verification" })).toHaveCount(0);
        assert.equal(await page.evaluate((key) => localStorage.getItem(key), key), expected);
      }
      assert.deepEqual(errors, []);
      report.cases.push({ name, width, height, status: "PASS" });
    } catch (error) {
      report.status = "FAIL";
      report.cases.push({ name, width, height, status: "FAIL", error: String(error) });
      await page.screenshot({ path: path.join(evidence, `${name}-failure.png`), fullPage: true });
    } finally {
      await context.close();
      await writeFile(path.join(evidence, "report.json"), JSON.stringify(report, null, 2));
    }
  }
  report.status = report.cases.every(({ status }) => status === "PASS") ? "PASS" : "FAIL";
} finally {
  await browser.close();
  await writeFile(path.join(evidence, "report.json"), JSON.stringify(report, null, 2));
}
console.log(JSON.stringify(report));
if (report.status === "FAIL") process.exitCode = 1;
