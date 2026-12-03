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
const evidence = path.resolve(process.env.QA_EVIDENCE_DIR || "/tmp/admin-reports-browser-evidence");
const requireDeps = createRequire(path.join(deps, "package.json"));
const { build } = requireDeps(path.join(deps, "node_modules/.pnpm/node_modules/esbuild"));
await mkdir(evidence, { recursive: true });
const fixtureImports = new Set([
  "@/contexts/auth-context",
  "next/navigation",
  "next/link",
  "@/lib/analytics",
  "@/hooks/use-skeleton-metric",
]);
const bundle = await build({
  entryPoints: [path.join(here, "entry.tsx")],
  bundle: true,
  write: false,
  platform: "browser",
  format: "iife",
  jsx: "automatic",
  target: "es2020",
  nodePaths: [path.join(deps, "node_modules")],
  define: { "process.env.NODE_ENV": '"development"' },
  plugins: [
    {
      name: "explicit-admin-report-fixtures",
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path: name }) =>
          fixtureImports.has(name) ? { path: path.join(here, "fixtures.tsx") } : undefined
        );
        builder.onResolve({ filter: /^@\// }, ({ path: name }) => {
          const base = path.join(source, name.slice(2));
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
const sourceSha = (
  await promisify(execFile)("git", ["rev-parse", "HEAD"], { cwd: source, encoding: "utf8" })
).stdout.trim();
const report = {
  status: "NOTRUN",
  scope:
    "Real React reports page; synthetic API and Auth/router fixtures; no real Auth/RLS or complete E2E acceptance",
  sourceSha,
  cases: [],
  sourceHashes: {},
};
for (const file of ["app/admin/reports/page.tsx", "components/admin/report-protocol.ts"]) {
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
const css = (await Promise.all(styles.map((file) => readFile(file, "utf8")))).join("\n");
report.cssFiles = styles;
const { chromium, expect } = requireDeps("@playwright/test");
const browser = await chromium.launch({ headless: true });
const patchCount = (page) =>
  page.evaluate(() => window.reportFixture.requests.filter((r) => r.method === "PATCH").length);
const enqueue = (page, method, reply) =>
  page.evaluate(
    ({ method, reply }) => {
      window.reportFixture[method].push(reply);
    },
    { method, reply }
  );
const release = async (page, method) => {
  await expect
    .poll(() => page.evaluate((kind) => Boolean(window.reportFixture.release[kind]), method))
    .toBe(true);
  await page.evaluate((kind) => window.reportFixture.release[kind](), method);
};
const opener = (page) => page.getByRole("button", { name: "Delete Content", exact: true });
const confirm = (page) => page.getByRole("button", { name: "Confirm", exact: true });
const dialog = (page) => page.getByRole("alertdialog");
const cases = [
  [
    "load-failure-retry",
    true,
    async (page) => {
      await expect(page.getByRole("alert")).toContainText("unavailable");
      await expect(page.getByText("No pending reports", { exact: true })).toHaveCount(0);
      await page.getByRole("button", { name: "Retry loading reports" }).click();
      await expect(opener(page)).toBeVisible();
      await enqueue(page, "get", { status: 200, body: { reports: [] } });
      await page.getByRole("button", { name: "Refresh reports", exact: true }).click();
      await expect(page.getByText("No pending reports", { exact: true })).toBeVisible();
    },
  ],
  [
    "http-202-preserves-notes",
    false,
    async (page) => {
      await enqueue(page, "patch", { status: 202, body: { success: true } });
      await opener(page).click();
      await page.getByLabel("Resolution Notes (Optional)").fill("Keep this operator note");
      await confirm(page).click();
      await expect(dialog(page)).toBeVisible();
      await expect(page.getByRole("alert")).toContainText("not confirmed");
      await expect(page.getByLabel("Resolution Notes (Optional)")).toHaveValue(
        "Keep this operator note"
      );
      await expect(page.getByText("Report resolved", { exact: true })).toHaveCount(0);
      assert.equal(await patchCount(page), 1);
    },
  ],
  [
    "cancel-escape-return-focus",
    false,
    async (page) => {
      await opener(page).focus();
      await page.keyboard.press("Enter");
      await expect(dialog(page)).toBeVisible();
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(opener(page)).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(dialog(page)).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(opener(page)).toBeFocused();
      assert.equal(await patchCount(page), 0);
    },
  ],
  [
    "doubleclick-refresh-failure-retry",
    false,
    async (page) => {
      await enqueue(page, "patch", { status: 200, body: { success: true }, hold: true });
      await enqueue(page, "get", { status: 503, body: {}, hold: true });
      await opener(page).click();
      await page.getByLabel("Resolution Notes (Optional)").fill("One resolution only");
      await confirm(page).evaluate((button) => {
        button.click();
        button.click();
      });
      await expect(page.getByRole("button", { name: "Submitting…" })).toBeDisabled();
      await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeDisabled();
      assert.equal(await patchCount(page), 1);
      await release(page, "PATCH");
      await expect(dialog(page)).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Refresh reports", exact: true })
      ).toBeFocused();
      await expect(opener(page)).toHaveCount(0);
      await release(page, "GET");
      await expect(page.getByRole("alert")).toContainText("resolution was submitted");
      await enqueue(page, "get", { status: 200, body: { reports: [] } });
      await page.getByRole("button", { name: "Retry loading reports" }).click();
      await expect(page.getByText("No pending reports", { exact: true })).toBeVisible();
      assert.equal(await patchCount(page), 1);
    },
  ],
  [
    "identity-switch-ignores-late-mutation",
    false,
    async (page) => {
      await enqueue(page, "patch", { status: 200, body: { success: true }, hold: true });
      await opener(page).click();
      await confirm(page).click();
      await enqueue(page, "get", { status: 200, body: { reports: [] } });
      await page.evaluate(() => window.reportFixture.switchIdentity());
      await expect(page.getByText("No pending reports", { exact: true })).toBeVisible();
      await release(page, "PATCH");
      // Flush the late response and React updates without relying on a fixed delay.
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      );
      await expect(page.getByText("Report resolved", { exact: true })).toHaveCount(0);
      await expect(dialog(page)).toHaveCount(0);
      assert.equal(await patchCount(page), 1);
    },
  ],
];
try {
  for (const width of [390, 1440]) {
    for (const [name, initialFailure, run] of cases) {
      const page = await browser.newPage({ viewport: { width, height: 1000 } });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.addInitScript((initialFailure) => {
        window.reportInitialGetFailure = initialFailure;
      }, initialFailure);
      await page.route("http://reports.fixture/**", (route) =>
        route.request().resourceType() === "document"
          ? route.fulfill({
              contentType: "text/html",
              body: '<!doctype html><html><body><div id="root"></div></body></html>',
            })
          : route.abort()
      );
      try {
        await page.goto("http://reports.fixture/");
        await page.addStyleTag({ content: css });
        await page.addScriptTag({ content: bundle.outputFiles[0].text });
        if (!initialFailure) await expect(opener(page)).toBeVisible();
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
