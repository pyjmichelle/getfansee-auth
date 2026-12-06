import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const here = path.dirname(fileURLToPath(import.meta.url));
const source = path.resolve(process.env.QA_SOURCE_ROOT || process.cwd());
const deps = path.resolve(process.env.QA_DEPS_ROOT || source);
const evidence = path.resolve(
  process.env.QA_EVIDENCE_DIR || "/tmp/profile-neutral-browser-evidence"
);
const requireDeps = createRequire(path.join(deps, "package.json"));
const { build } = requireDeps(path.join(deps, "node_modules/.pnpm/node_modules/esbuild"));
await mkdir(evidence, { recursive: true });
const fixtureImports = new Set([
  "@/contexts/auth-context",
  "next/navigation",
  "next/link",
  "@/lib/auth",
  "@/lib/storage",
  "@/hooks/use-wallet-balance",
  "@/hooks/use-skeleton-metric",
]);
// Match the ordinary client build: public test/payment flags are off. Next does
// not expose the server-only ALPHA_PHASE variable to client components.
const clientDefines = {
  "process.env.NODE_ENV": '"development"',
  "process.env.NEXT_PUBLIC_TEST_MODE": '"false"',
  "process.env.NEXT_PUBLIC_CRYPTO_TOPUP_ENABLED": '"false"',
  "process.env.ALPHA_PHASE": "undefined",
  // No analytics connection is supplied by these synthetic fixtures.
  "process.env.NEXT_PUBLIC_POSTHOG_KEY": "undefined",
  "process.env.NEXT_PUBLIC_POSTHOG_HOST": "undefined",
  "process.env.PLAYWRIGHT_TEST_MODE": "undefined",
};
const bundle = await build({
  entryPoints: [path.join(here, "entry.tsx")],
  bundle: true,
  write: false,
  metafile: true,
  outfile: path.join(evidence, "profile.js"),
  platform: "browser",
  format: "iife",
  jsx: "automatic",
  target: "es2020",
  nodePaths: [path.join(deps, "node_modules")],
  define: clientDefines,
  plugins: [
    {
      name: "explicit-profile-fixtures",
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path: name }) =>
          fixtureImports.has(name) ? { path: path.join(here, "fixtures.tsx") } : undefined
        );
        builder.onResolve({ filter: /^@\// }, ({ path: name }) => {
          const root =
            existsSync(path.join(source, name.slice(2))) ||
            [".tsx", ".ts", ".js"].some((ext) => existsSync(path.join(source, name.slice(2) + ext)))
              ? source
              : path.resolve(process.env.QA_SHARED_ROOT || deps);
          const base = path.join(root, name.slice(2));
          const resolved = [
            base,
            `${base}.tsx`,
            `${base}.ts`,
            `${base}.js`,
            path.join(base, "index.tsx"),
          ].find((candidate) => existsSync(candidate) && path.extname(candidate));
          assert(resolved, `Cannot resolve ${name}`);
          return { path: resolved };
        });
      },
    },
  ],
});
const browserScript =
  bundle.outputFiles.find((file) => file.path.endsWith(".js")).text +
  "\n//# sourceURL=profile-neutral-harness.js\n";
assert(
  !/\bprocess\.env(?:\.|\[)/.test(browserScript),
  "Unexpected client environment reference in bundle"
);
await writeFile(path.join(evidence, "profile.js"), browserScript);
const productSources = [
  "app/me/page.tsx",
  "app/me/profile-load.ts",
  "app/me/profile-save.ts",
  "app/me/profile-write.ts",
];
for (const file of productSources) {
  assert(
    Object.keys(bundle.metafile.inputs).some(
      (input) => path.resolve(source, input) === path.join(source, file)
    ),
    `Real product source required in harness bundle: ${file}`
  );
}
const sourceSha = (
  await promisify(execFile)("git", ["rev-parse", "HEAD"], { cwd: source, encoding: "utf8" })
).stdout.trim();
const report = {
  status: "NOTRUN",
  scope:
    "Real React Settings page and shared shell; synthetic Auth/API/avatar/wallet/router fixtures, no real Auth/Storage/persistence acceptance",
  sourceSha,
  clientDefines,
  bundleSha256: createHash("sha256").update(browserScript).digest("hex"),
  cases: [],
  sourceHashes: {},
};
for (const file of [
  ...productSources,
  "app/me/me-v6.css",
  "components/page-shell.tsx",
  "components/ui/sonner.tsx",
  "styles/neutral-v6.css",
]) {
  report.sourceHashes[file] = createHash("sha256")
    .update(await readFile(path.join(source, file)))
    .digest("hex");
}
const reportFile = path.join(evidence, "report.json");
await writeFile(reportFile, JSON.stringify(report, null, 2));
if (process.argv.includes("--compile-only")) {
  console.log(
    JSON.stringify({
      status: "COMPILE_OK",
      browserStatus: "NOTRUN",
      sourceSha,
      bundleBytes: bundle.outputFiles[0].contents.length,
    })
  );
  process.exit(0);
}
async function cssFiles(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await cssFiles(full)));
    else if (entry.name.endsWith(".css")) files.push(full);
  }
  return files;
}
const styles = process.env.QA_CSS_FILE
  ? [process.env.QA_CSS_FILE]
  : await cssFiles(path.join(deps, ".next/static"));
assert(
  styles.length,
  "Real generated product CSS required via QA_CSS_FILE or QA_DEPS_ROOT/.next/static"
);
const styleContents = await Promise.all(styles.map((file) => readFile(file, "utf8")));
const css =
  styleContents.join("\n") +
  "\n" +
  bundle.outputFiles
    .filter((file) => file.path.endsWith(".css"))
    .map((file) => file.text)
    .join("\n");
report.cssFiles = styles;
report.cssSourceHashes = Object.fromEntries(
  styles.map((file, index) => [
    file,
    createHash("sha256").update(styleContents[index]).digest("hex"),
  ])
);
report.injectedCssSha256 = createHash("sha256").update(css).digest("hex");
await writeFile(path.join(evidence, "profile.css"), css);
const { chromium, expect } = requireDeps("@playwright/test");
const browser = await chromium.launch({ headless: true });
const enqueue = (page, url, reply) =>
  page.evaluate(
    ({ url, reply }) => {
      (window.profileFixture.replies[url] ||= []).push(reply);
    },
    { url, reply }
  );
const release = async (page, url) => {
  await expect
    .poll(() => page.evaluate((url) => Boolean(window.profileFixture.release[url]), url))
    .toBe(true);
  await page.evaluate((url) => window.profileFixture.release[url](), url);
};
const tab = (page, name) => page.getByRole("tab", { name, exact: true });
const writes = (page) =>
  page.evaluate(() =>
    window.profileFixture.requests.filter((r) => r.path === "/api/profile/general")
  );
const cases = [
  [
    "load-failure-retry",
    { initialFailure: true },
    async (page) => {
      await expect(page.getByRole("alert")).toContainText("Retry before editing");
      await expect(page.getByRole("button", { name: "Edit Profile" })).toHaveCount(0);
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(page.getByLabel("Display Name", { exact: true })).toHaveValue("Fixture Fan");
    },
  ],
  [
    "save-failure-retry-busy",
    {},
    async (page) => {
      await page.getByRole("button", { name: "Edit Profile" }).click();
      await page.getByLabel("Display Name", { exact: true }).fill("Updated Fan");
      await enqueue(page, "/api/profile/general", { status: 503, body: {}, hold: true });
      await page.getByRole("button", { name: "Save Changes" }).click();
      await expect(page.getByRole("button", { name: "Saving..." })).toBeDisabled();
      await expect(page.getByLabel("Display Name", { exact: true })).toBeDisabled();
      await release(page, "/api/profile/general");
      await expect(
        page.getByText("Your profile wasn't saved. Please try again.", { exact: true })
      ).toBeVisible();
      await expect(page.getByLabel("Display Name", { exact: true })).toHaveValue("Updated Fan");
      await page.getByRole("button", { name: "Save Changes" }).click();
      await expect(page.getByRole("button", { name: "Edit Profile" })).toBeVisible();
      const requests = await writes(page);
      assert.equal(requests.length, 2);
      assert.equal(requests[1].body.display_name, "Updated Fan");
      assert.equal(requests[1].owner, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    },
  ],
  [
    "avatar-upload-acknowledgement",
    {},
    async (page) => {
      await page.getByRole("button", { name: "Edit Profile" }).click();
      await page.getByLabel("Choose avatar file").setInputFiles({
        name: "avatar.png",
        mimeType: "image/png",
        buffer: Buffer.from("fixture image"),
      });
      await expect(page.getByText("Avatar updated successfully", { exact: true })).toBeVisible();
      assert.equal((await writes(page))[0].body.avatar_url, "/fixture-avatar.png");
      assert.equal(await page.evaluate(() => window.profileFixture.uploads.length), 1);
    },
  ],
  [
    "saved-loading-error-retry-empty-populated",
    {},
    async (page) => {
      await enqueue(page, "/api/save/creator", { status: 503, body: {}, hold: true });
      await tab(page, "Saved").click();
      await expect(page.getByRole("status", { name: "Loading saved creators" })).toBeVisible();
      await release(page, "/api/save/creator");
      await expect(
        page.getByText("Couldn't load your saved creators.", { exact: true })
      ).toBeVisible();
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(page.getByRole("link", { name: "Discover creators" })).toHaveAttribute(
        "href",
        "/creators"
      );
      await page.reload();
      await page.addStyleTag({ content: css });
      await page.addScriptTag({
        content: browserScript,
      });
      await expect(tab(page, "Saved")).toBeVisible();
      await enqueue(page, "/api/save/creator", {
        status: 200,
        body: {
          creators: [
            {
              id: "creator-fixture",
              display_name: "Saved fixture",
              bio: "A real list shape",
              avatar_url: null,
            },
          ],
        },
      });
      await tab(page, "Saved").click();
      await expect(page.getByRole("link", { name: /Saved fixture/ })).toHaveAttribute(
        "href",
        "/creator/creator-fixture"
      );
    },
  ],
  [
    "saved-owner-switch-hides-cache",
    {},
    async (page) => {
      await enqueue(page, "/api/save/creator", {
        status: 200,
        body: {
          creators: [{ id: "owner-a", display_name: "Owner A saved", avatar_url: null, bio: null }],
        },
      });
      await tab(page, "Saved").click();
      await expect(page.getByRole("link", { name: /Owner A saved/ })).toBeVisible();
      await enqueue(page, "/api/save/creator", { status: 200, body: { creators: [] }, hold: true });
      await page.evaluate(() => window.profileFixture.switchIdentity());
      await expect(page.getByTestId("me-page-ready")).toBeVisible();
      await expect(tab(page, "Saved")).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("link", { name: /Owner A saved/ })).toHaveCount(0);
      await expect(page.getByRole("status", { name: "Loading saved creators" })).toBeVisible();
      await release(page, "/api/save/creator");
      await expect(page.getByRole("link", { name: "Discover creators" })).toBeVisible();
    },
  ],
  [
    "saved-owner-switch-discards-late-response",
    {},
    async (page) => {
      await enqueue(page, "/api/save/creator", {
        status: 200,
        body: {
          creators: [
            { id: "owner-a", display_name: "Late owner A saved", avatar_url: null, bio: null },
          ],
        },
        hold: true,
      });
      await tab(page, "Saved").click();
      await expect(page.getByRole("status", { name: "Loading saved creators" })).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(() => Boolean(window.profileFixture.release["/api/save/creator"]))
        )
        .toBe(true);
      await enqueue(page, "/api/save/creator", {
        status: 200,
        body: {
          creators: [{ id: "owner-b", display_name: "Owner B saved", avatar_url: null, bio: null }],
        },
      });
      await page.evaluate(() => window.profileFixture.switchIdentity());
      await expect(page.getByRole("link", { name: /Owner B saved/ })).toBeVisible();
      await release(page, "/api/save/creator");
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      );
      await expect(page.getByRole("link", { name: /Late owner A saved/ })).toHaveCount(0);
      await expect(page.getByRole("link", { name: /Owner B saved/ })).toBeVisible();
      assert.equal(
        await page.evaluate(
          () => window.profileFixture.requests.filter((r) => r.path === "/api/save/creator").length
        ),
        2
      );
    },
  ],
  [
    "password-validation-request",
    {},
    async (page) => {
      await tab(page, "Security").click();
      await page.getByLabel("Current Password", { exact: true }).fill("oldpassword");
      await page.getByLabel("New Password", { exact: true }).fill("short");
      await page.getByLabel("Confirm New Password", { exact: true }).fill("short");
      await page.getByRole("button", { name: "Update Password" }).click();
      await expect(
        page.getByText("New password must be at least 8 characters", { exact: true })
      ).toBeVisible();
      await page.getByLabel("New Password", { exact: true }).fill("newpassword");
      await page.getByLabel("Confirm New Password", { exact: true }).fill("newpassword");
      await page.getByRole("button", { name: "Update Password" }).click();
      await expect(page.getByText("Password changed successfully", { exact: true })).toBeVisible();
      await expect(page.getByLabel("Current Password", { exact: true })).toHaveValue("");
      assert.equal(
        await page.evaluate(
          () =>
            window.profileFixture.requests.filter((r) => r.path === "/api/profile/password").length
        ),
        1
      );
    },
  ],
  [
    "fan-upgrade-kyc-required",
    {},
    async (page) => {
      await tab(page, "Account").click();
      await expect(page.getByText("Read only", { exact: true })).toBeVisible();
      await enqueue(page, "/api/creator/create", { status: 403, body: { error: "KYC_REQUIRED" } });
      await page.getByTestId("become-creator-button").click();
      await expect
        .poll(() => page.evaluate(() => window.profileFixture.routes))
        .toContain("/creator/upgrade/kyc");
      await expect(page.getByTestId("become-creator-button")).toBeEnabled();
    },
  ],
  [
    "creator-account-has-no-upgrade",
    { creator: true },
    async (page) => {
      await tab(page, "Account").click();
      await expect(page.getByTestId("become-creator-button")).toHaveCount(0);
      await expect(page.getByRole("tabpanel")).toContainText("creator");
    },
  ],
  [
    "owner-switch-discards-late-save",
    {},
    async (page) => {
      await page.getByRole("button", { name: "Edit Profile" }).click();
      await page.getByLabel("Display Name", { exact: true }).fill("Old owner change");
      await enqueue(page, "/api/profile/general", {
        status: 200,
        body: { success: true },
        hold: true,
      });
      await page.getByRole("button", { name: "Save Changes" }).click();
      await page.evaluate(() => window.profileFixture.switchIdentity());
      await expect(page.getByLabel("Display Name", { exact: true })).toHaveValue("Second Fan");
      await release(page, "/api/profile/general");
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      );
      await expect(page.getByText("Profile updated successfully", { exact: true })).toHaveCount(0);
      await expect(page.getByLabel("Display Name", { exact: true })).toHaveValue("Second Fan");
      assert.equal((await writes(page)).length, 1);
    },
  ],
  [
    "keyboard-focus-layout-logout",
    {},
    async (page) => {
      await tab(page, "Profile").focus();
      await page.keyboard.press("ArrowRight");
      await expect(tab(page, "Saved")).toBeFocused();
      await expect(tab(page, "Saved")).toHaveAttribute("aria-selected", "true");
      const outline = await tab(page, "Saved").evaluate((el) => getComputedStyle(el).outlineWidth);
      assert.equal(outline, "2px");
      await tab(page, "Profile").click();
      const metrics = await page.locator(".gfs-settings").evaluate((el) => ({
        overflowing: el.scrollWidth > el.clientWidth,
        font: getComputedStyle(el).fontFamily,
        targets: [...el.querySelectorAll("button")]
          .filter((b) => b.getBoundingClientRect().height > 0)
          .map((b) => b.getBoundingClientRect().height),
        inputHeight: el.querySelector("input").getBoundingClientRect().height,
      }));
      assert.equal(metrics.overflowing, false);
      assert.match(metrics.font, /Segoe UI/);
      assert(metrics.targets.every((height) => height >= 44));
      assert(metrics.inputHeight >= 44);
      const biography = await page.getByLabel("Bio", { exact: true }).evaluate((element) => {
        const style = getComputedStyle(element),
          box = element.getBoundingClientRect();
        const radius = Math.min(
          parseFloat(style.borderTopLeftRadius),
          box.width / 2,
          box.height / 2
        );
        const x = parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth);
        const y = parseFloat(style.paddingTop) + parseFloat(style.borderTopWidth);
        // The content's top-left must lie inside the rounded clipping boundary.
        return {
          firstGlyphUnclipped:
            x >= radius || y >= radius || (radius - x) ** 2 + (radius - y) ** 2 <= radius ** 2,
          overflowing: element.scrollWidth > element.clientWidth,
          radius,
          x,
          y,
        };
      });
      assert(biography.firstGlyphUnclipped, JSON.stringify(biography));
      assert.equal(biography.overflowing, false);
      await page.getByRole("button", { name: "Edit Profile" }).focus();
      await page.keyboard.press("Enter");
      // The natural order includes the roving Settings tab and its focusable
      // panel between the identity action and the avatar file input.
      const focusTrace = { width: page.viewportSize().width, steps: [] };
      (report.keyboardFocusTraces ||= []).push(focusTrace);
      const recordFocus = () =>
        page.evaluate(() => {
          const el = document.activeElement;
          return {
            tag: el?.tagName,
            role: el?.getAttribute("role"),
            label: el?.getAttribute("aria-label"),
            id: el?.id,
            type: el?.getAttribute("type"),
            text: el?.textContent?.trim().slice(0, 100),
          };
        });
      focusTrace.steps.push(await recordFocus());
      const avatarInput = page.getByLabel("Choose avatar file");
      for (let step = 0; step < 8; step += 1) {
        if (await avatarInput.evaluate((el) => el === document.activeElement)) break;
        await page.keyboard.press("Tab");
        focusTrace.steps.push(await recordFocus());
      }
      await expect(page.getByLabel("Choose avatar file")).toBeFocused();
      assert.equal(
        await page
          .locator(".gfs-settings-upload")
          .evaluate((el) => getComputedStyle(el).outlineWidth),
        "2px"
      );
      await page.getByRole("button", { name: "Log out of your account", exact: true }).click();
      await expect.poll(() => page.evaluate(() => window.profileFixture.routes)).toContain("/auth");
      assert.equal(await page.evaluate(() => window.profileFixture.signOuts), 1);
    },
  ],
];
try {
  for (const width of [390, 1440, 320, 375, 430, 768]) {
    const selected = [390, 1440].includes(width)
      ? cases
      : cases.filter(([name]) => name === "keyboard-focus-layout-logout");
    for (const [name, config, run] of selected) {
      const page = await browser.newPage({ viewport: { width, height: 1000 } });
      const errors = [];
      page.on("pageerror", (error) => {
        errors.push({ name: error.name, message: error.message, stack: error.stack });
        console.error(`[profile browser] ${width}/${name}: ${error.stack || error.message}`);
      });
      await page.addInitScript((config) => {
        window.profileInitialFailure = config.initialFailure;
        window.profileCreator = config.creator;
      }, config);
      await page.route("http://profile.fixture/**", (route) =>
        route.request().resourceType() === "document"
          ? route.fulfill({
              contentType: "text/html",
              body: '<!doctype html><html lang="en" class="dark"><body><div id="root"></div></body></html>',
            })
          : route.abort()
      );
      try {
        await page.goto("http://profile.fixture/me");
        await page.addStyleTag({ content: css });
        await page.addScriptTag({
          content: browserScript,
        });
        if (!config.initialFailure) await expect(page.getByTestId("me-page-ready")).toBeVisible();
        await run(page);
        assert.deepEqual(errors, [], "No browser page errors");
        const screenshot = `${width}-${name}.png`;
        await page.screenshot({ path: path.join(evidence, screenshot), fullPage: true });
        report.cases.push({ width, name, status: "PASS", screenshot });
      } catch (error) {
        report.cases.push({
          width,
          name,
          status: "FAIL",
          error: String(error),
          pageErrors: errors,
        });
        await page.screenshot({
          path: path.join(evidence, `${width}-${name}-FAIL.png`),
          fullPage: true,
        });
        throw error;
      } finally {
        await page.close();
        await writeFile(reportFile, JSON.stringify(report, null, 2));
      }
    }
  }
  report.status = "PASS";
} catch (error) {
  report.status = "FAIL";
  throw error;
} finally {
  await browser.close();
  await writeFile(reportFile, JSON.stringify(report, null, 2));
}
console.log(
  JSON.stringify({ status: report.status, sourceSha, cases: report.cases.length, reportFile })
);
