import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";

const here = path.dirname(fileURLToPath(import.meta.url));
// Resolve product imports from the execution checkout, including when this
// runner is invoked by absolute path from a different integration worktree.
const source = path.resolve(process.env.QA_SOURCE_ROOT || process.cwd());
assert(
  existsSync(path.join(source, "components/multi-media-upload.tsx")),
  "Run from the product repository root or set QA_SOURCE_ROOT"
);
const deps = process.env.QA_DEPS_ROOT || "/workspace/getfansee-m0-integration";
const evidence = process.env.QA_EVIDENCE_DIR || "/workspace/getfansee-m2-evidence/media-components";
const requireDeps = createRequire(path.join(deps, "package.json"));
const { build } = requireDeps(path.join(deps, "node_modules/.pnpm/node_modules/esbuild"));
await mkdir(evidence, { recursive: true });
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
      name: "only-sdk-transport-fixture",
      setup(builder) {
        builder.onResolve({ filter: /supabase-browser$/ }, () => ({
          path: path.join(here, "sdk-transport-fixture.ts"),
        }));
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
          assert(resolved, `Cannot resolve source import ${name}`);
          return { path: resolved };
        });
      },
    },
  ],
});
const sourceSha = (
  await promisify(execFile)("git", ["rev-parse", "HEAD"], { cwd: source, encoding: "utf8" })
).stdout.trim();
const scope =
  "Browser component test; API + SDK transport fixtures; no SSR/auth/persistence acceptance";
const report = {
  status: "NOTRUN",
  scope,
  sourceSha,
  executor: process.env.QA_EXECUTOR || "UNSPECIFIED",
  reviewer: "NOTRUN — independent UI review required",
  cases: [],
};
report.sourceHashes = Object.fromEntries(
  await Promise.all(
    [
      "components/multi-media-upload.tsx",
      "components/media-display.tsx",
      "components/ui/button.tsx",
      "lib/storage.ts",
      "lib/media-contract.ts",
    ].map(async (file) => [
      file,
      createHash("sha256")
        .update(await readFile(path.join(source, file)))
        .digest("hex"),
    ])
  )
);
await writeFile(path.join(evidence, "report.json"), JSON.stringify(report, null, 2));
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
  const result = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) result.push(...(await cssFiles(full)));
    else if (entry.name.endsWith(".css")) result.push(full);
  }
  return result;
}
const styles = process.env.QA_CSS_FILE
  ? [process.env.QA_CSS_FILE]
  : await cssFiles(path.join(deps, ".next/static"));
assert(
  styles.length,
  "Use real generated product CSS via QA_CSS_FILE or QA_DEPS_ROOT/.next/static"
);
const css = (await Promise.all(styles.map((file) => readFile(file, "utf8")))).join("\n");
report.cssFiles = styles;
const { chromium, expect } = requireDeps("@playwright/test");
report.playwrightVersion = requireDeps("@playwright/test/package.json").version;
const browser = await chromium.launch({ headless: true });
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a/pkAAAAASUVORK5CYII=",
  "base64"
);
const id = (n) => `aaaaaaaa-aaaa-aaaa-aaaa-${String(n).padStart(12, "0")}`;
const state = async (page) => JSON.parse(await page.getByTestId("parent-state").innerText());
async function targets(page) {
  const bounds = await page.locator("section button:visible").evaluateAll((buttons) =>
    buttons.map((button) => ({
      text: button.textContent,
      width: button.getBoundingClientRect().width,
      height: button.getBoundingClientRect().height,
    }))
  );
  assert(bounds.length, "At least one visible product button required");
  for (const bound of bounds)
    assert(bound.width >= 44 && bound.height >= 44, JSON.stringify(bound));
  return bounds;
}
async function choose(
  page,
  files = [{ name: "synthetic.png", mimeType: "image/png", buffer: png }],
  keyboard = false
) {
  const chooser = page.waitForEvent("filechooser");
  const button = page.getByRole("button", { name: /Click or drag|Add more files/ });
  if (keyboard) {
    await button.focus();
    await page.keyboard.press("Enter");
  } else await button.click();
  await (await chooser).setFiles(files);
}
const cases = [
  [
    "completion-failure-retry",
    "upload",
    async (page, fixture, capture) => {
      fixture.completionFails = 1;
      await targets(page);
      // Empty chooser selection is cancellation: no upload/callback.
      await choose(page, [], true);
      assert.equal(fixture.requests.length, 0);
      await choose(page, undefined, true);
      await expect(page.getByRole("alert")).toContainText("No new files were added");
      assert.deepEqual((await state(page)).files, []);
      assert.equal((await state(page)).callbacks, 0);
      assert.equal(fixture.requests.filter((r) => r.method === "DELETE").length, 1);
      await capture("completion-error");
      fixture.holdCompletion = true;
      await choose(page);
      await expect(
        page.getByText("Uploading and verifying files… Please wait before publishing.")
      ).toBeVisible();
      await expect.poll(() => Boolean(fixture.releaseCompletion)).toBe(true);
      assert.deepEqual((await state(page)).files, []);
      assert.equal((await state(page)).callbacks, 0);
      assert.equal((await state(page)).busy, true);
      await expect(page.getByTestId("file-input")).toBeDisabled();
      await capture("awaiting-completion");
      fixture.releaseCompletion();
      await expect.poll(async () => (await state(page)).files.length).toBe(1);
      assert.deepEqual((await state(page)).files[0], fixture.completed.at(-1));
      assert.equal((await state(page)).callbacks, 1);
      assert.equal((await state(page)).busy, false);
      assert(!JSON.stringify((await state(page)).files).includes("fixture-upload-only"));
      await targets(page);
    },
  ],
  [
    "delete-failure-retry",
    "upload",
    async (page, fixture, capture) => {
      await choose(page);
      await expect.poll(async () => (await state(page)).files.length).toBe(1);
      fixture.deleteFails = 1;
      const remove = page.getByRole("button", { name: "Remove synthetic.png" });
      await remove.focus();
      await page.keyboard.press("Space");
      await expect(page.getByRole("alert")).toContainText("still in your draft");
      assert.equal((await state(page)).files.length, 1);
      assert.equal((await state(page)).callbacks, 1);
      await targets(page);
      await capture("delete-error");
      await remove.click();
      await expect.poll(async () => (await state(page)).files.length).toBe(0);
      assert.equal((await state(page)).callbacks, 2);
      assert.equal(fixture.requests.filter((r) => r.method === "DELETE").length, 2);
    },
  ],
  [
    "locked-zero-media-requests",
    "locked",
    async (page, fixture) => {
      await expect(page.getByText("Unlock for $1.00")).toHaveCount(2);
      await targets(page);
      const button = page.getByRole("button", { name: "Unlock for $1.00" });
      await button.focus();
      await page.keyboard.press("Enter");
      await expect.poll(async () => (await state(page)).unlocks).toBe(1);
      assert.equal(await page.locator("img,video").count(), 0);
      assert.equal(fixture.requests.length, 0);
    },
  ],
  [
    "gateway-404-retry",
    "gateway",
    async (page, fixture, capture) => {
      await expect(page.getByText("Media unavailable.")).toBeVisible();
      await targets(page);
      await capture("gateway-404");
      fixture.gatewayFails = 0;
      await page.getByRole("button", { name: "Retry media" }).focus();
      await page.keyboard.press("Enter");
      await expect
        .poll(() => page.getByRole("img").evaluate((img) => img.complete && img.naturalWidth > 0))
        .toBe(true);
      assert.equal(await page.getByText("Media unavailable.").count(), 0);
      assert.equal(fixture.requests.filter((r) => r.method === "GET").length, 2);
    },
  ],
  [
    "changed-source-after-failure",
    "switch",
    async (page, fixture, capture) => {
      await expect(page.getByText("Media unavailable.")).toBeVisible();
      assert.equal(await page.locator("img").count(), 0);
      assert.equal(await page.getByRole("button", { name: "Retry media" }).count(), 0);
      await capture("old-source-unavailable");
      fixture.gatewayFails = 0;
      await page.getByRole("button", { name: "Change media source" }).focus();
      await page.keyboard.press("Enter");
      const image = page.getByRole("img", { name: "Changing gateway PNG" });
      await expect(image).toBeVisible();
      await expect.poll(() => image.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
      assert.equal(await page.getByText("Media unavailable.").count(), 0);
      assert.equal(fixture.requests.filter((r) => r.method === "GET").length, 2);
      assert.equal(fixture.requests.at(-1).path, "/api/media/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
      await targets(page);
    },
  ],
  [
    "empty-legacy-no-example-fallback",
    "fallback",
    async (page, fixture) => {
      await expect(page.getByText("No media available.")).toBeVisible();
      await expect(page.getByText("Media unavailable.")).toBeVisible();
      assert.equal(await page.locator("img,video").count(), 0);
      assert.equal(fixture.requests.length, 0);
      assert.equal(await page.getByRole("button", { name: "Retry media" }).count(), 0);
    },
  ],
  [
    "ten-small-files-count-boundary",
    "upload",
    async (page, fixture) => {
      await choose(
        page,
        Array.from({ length: 11 }, (_, i) => ({
          name: `${i}.png`,
          mimeType: "image/png",
          buffer: png,
        }))
      );
      await expect(page.getByRole("alert")).toContainText("up to 10 new files");
      assert.equal(fixture.requests.length, 0);
      await choose(
        page,
        Array.from({ length: 10 }, (_, i) => ({
          name: `${i}.png`,
          mimeType: "image/png",
          buffer: png,
        }))
      );
      await expect.poll(async () => (await state(page)).files.length).toBe(10);
      assert.equal((await state(page)).callbacks, 1);
      await expect(page.getByTestId("file-input")).toBeDisabled();
      assert.equal(await page.getByRole("button", { name: /Add more files/ }).count(), 0);
      await targets(page);
    },
  ],
  [
    "invalid-mime-no-transport",
    "upload",
    async (page, fixture) => {
      await choose(page, [
        { name: "invalid.txt", mimeType: "text/plain", buffer: Buffer.from("synthetic") },
      ]);
      await expect(page.getByRole("alert")).toBeVisible();
      assert.equal(fixture.requests.length, 0);
      assert.deepEqual((await state(page)).files, []);
      await expect(page.getByTestId("file-input")).toBeEnabled();
    },
  ],
];
try {
  for (const width of [390, 1440])
    for (const [name, scenario, run] of cases) {
      const context = await browser.newContext({
        viewport: { width, height: 1000 },
        serviceWorkers: "block",
      });
      const page = await context.newPage();
      const fixture = {
        requests: [],
        completed: [],
        tickets: new Map(),
        completionFails: 0,
        deleteFails: 0,
        gatewayFails: scenario === "gateway" || scenario === "switch" ? 1 : 0,
        external: [],
        pageErrors: [],
        sdkTransfers: [],
      };
      page.on("pageerror", (error) => fixture.pageErrors.push(error.message));
      await context.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== "http://media-components.invalid") {
          fixture.external.push(url.origin);
          return route.abort();
        }
        const pathname = url.pathname;
        if (pathname === "/__qa_media_components")
          return route.fulfill({
            contentType: "text/html",
            body: '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/__qa.css"></head><body><div id="root"></div><script src="/__qa.js"></script></body></html>',
          });
        if (pathname === "/__qa.js")
          return route.fulfill({
            contentType: "text/javascript",
            body: bundle.outputFiles[0].text,
          });
        if (pathname === "/__qa.css") return route.fulfill({ contentType: "text/css", body: css });
        if (pathname === "/__qa_sdk_upload") {
          assert.equal(request.headers()["x-qa-bucket"], "media");
          assert.equal(request.headers()["x-qa-token"], "fixture-upload-only");
          assert.equal(request.headers()["x-qa-cache-control"], "0");
          assert.equal(request.headers()["content-type"], "image/png");
          assert.deepEqual(request.postDataBuffer(), png);
          fixture.sdkTransfers.push({
            path: request.headers()["x-qa-path"],
            bytes: request.postDataBuffer().length,
          });
          return route.fulfill({ json: { fixture: true } });
        }
        if (pathname.startsWith("/api/media/")) {
          fixture.requests.push({
            method: request.method(),
            path: pathname,
            body: request.postDataJSON(),
          });
          if (request.method() === "GET")
            return route.fulfill({
              status: fixture.gatewayFails ? 404 : 200,
              contentType: fixture.gatewayFails ? "text/plain" : "image/png",
              headers: { "Cache-Control": "private, no-store" },
              body: fixture.gatewayFails ? "Synthetic unavailable" : png,
            });
          if (pathname === "/api/media/uploads") {
            const meta = request.postDataJSON();
            const uploadId = id(fixture.tickets.size + 1);
            assert.deepEqual(Object.keys(meta).sort(), ["fileName", "fileSize", "mimeType"]);
            assert.equal(meta.fileSize, png.length);
            fixture.tickets.set(uploadId, meta);
            return route.fulfill({
              json: {
                success: true,
                uploadId,
                path: `fixture-owner/pending/${uploadId}/source.png`,
                token: "fixture-upload-only",
              },
            });
          }
          const uploadId = pathname.split("/").at(-1);
          if (request.method() === "DELETE")
            return route.fulfill({
              status: fixture.deleteFails-- > 0 ? 503 : 200,
              json: { success: fixture.deleteFails < 0 },
            });
          assert(
            fixture.sdkTransfers.some((transfer) => transfer.path.includes(uploadId)),
            "SDK transfer must precede completion"
          );
          if (fixture.holdCompletion)
            await new Promise((resolve) => {
              fixture.releaseCompletion = resolve;
            });
          if (fixture.completionFails-- > 0)
            return route.fulfill({ status: 503, json: { success: false } });
          const meta = fixture.tickets.get(uploadId);
          assert(meta);
          const media = {
            uploadId,
            url: pathname,
            type: "image",
            fileName: meta.fileName,
            fileSize: meta.fileSize,
            mimeType: meta.mimeType,
          };
          fixture.completed.push(media);
          return route.fulfill({ json: { success: true, media } });
        }
        fixture.external.push(pathname);
        return route.abort();
      });
      const prefix = `${width}-${name}`;
      const capture = async (suffix) => {
        await page.screenshot({
          path: path.join(evidence, `${prefix}-${suffix}.png`),
          fullPage: true,
        });
        await writeFile(path.join(evidence, `${prefix}-${suffix}.html`), await page.content());
      };
      let result;
      try {
        await page.goto(
          `http://media-components.invalid/__qa_media_components?scenario=${scenario}`
        );
        await expect(page.getByTestId("parent-state")).toBeVisible();
        await run(page, fixture, capture);
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
          false,
          "No horizontal overflow"
        );
        assert.deepEqual(fixture.external, [], "All external and unexpected requests forbidden");
        assert.deepEqual(fixture.pageErrors, []);
        result = {
          width,
          name,
          status: "PASS",
          parentState: await state(page),
          requests: fixture.requests,
          sdkTransfers: fixture.sdkTransfers,
        };
      } catch (error) {
        result = {
          width,
          name,
          status: "FAIL",
          error: error.stack,
          requests: fixture.requests,
          external: fixture.external,
          pageErrors: fixture.pageErrors,
        };
      }
      await capture(result.status.toLowerCase());
      report.cases.push(result);
      await writeFile(path.join(evidence, "report.json"), JSON.stringify(report, null, 2));
      await context.close();
    }
  report.status = report.cases.every((entry) => entry.status === "PASS") ? "PASS" : "FAIL";
} finally {
  await browser.close();
  await writeFile(path.join(evidence, "report.json"), JSON.stringify(report, null, 2));
}
console.log(JSON.stringify({ status: report.status, cases: report.cases.length, evidence, scope }));
if (report.status !== "PASS") process.exitCode = 1;
