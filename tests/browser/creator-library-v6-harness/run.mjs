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
  process.env.QA_EVIDENCE_DIR || "/tmp/creator-library-v6-browser-evidence"
);
const requireDeps = createRequire(path.join(deps, "package.json"));
const { build } = requireDeps(path.join(deps, "node_modules/.pnpm/node_modules/esbuild"));
await mkdir(evidence, { recursive: true });
const fixtureImports = new Set([
  "@/components/multi-media-upload",
  "@/contexts/auth-context",
  "next/navigation",
  "next/link",
  "@/lib/auth",
  "@/lib/wallet",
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
  outfile: path.join(evidence, "creator-library.js"),
  platform: "browser",
  format: "iife",
  jsx: "automatic",
  target: "es2020",
  nodePaths: [path.join(deps, "node_modules")],
  define: clientDefines,
  plugins: [
    {
      name: "explicit-creator-fixtures",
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
  "\n//# sourceURL=creator-library-v6-harness.js\n";
await writeFile(path.join(evidence, "creator-library.js"), browserScript);
assert(
  !/\bprocess\.env(?:\.|\[)/.test(browserScript),
  "Unexpected client environment reference in bundle"
);
await writeFile(path.join(evidence, "creator-library.js"), browserScript);
const productSources = [
  "app/creator/new-post/page.tsx",
  "components/tag-selector.tsx",
  "app/creator/studio/post/success/PublishSuccessPageClient.tsx",
  "app/creator/studio/post/list/page.tsx",
  "app/creator/studio/post/list/archive-dialog.tsx",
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
    "Real Creator library, MediaAsset, StudioShell and PageShell; synthetic Auth/router/HTTP fixtures. Real SDK Auth/Storage integration remains BLOCKED.",
  sourceSha,
  clientDefines,
  bundleSha256: createHash("sha256").update(browserScript).digest("hex"),
  cases: [],
  sourceHashes: {},
};
for (const file of [
  ...productSources,
  "app/creator/studio/post/list/creator-library-v6.css",
  "app/creator/new-post/editor.css",
  "components/page-shell.tsx",
  "components/shells/studio-shell.tsx",
  "components/ui/sonner.tsx",
  "styles/neutral-v6.css",
  "tests/browser/creator-library-v6-harness/run.mjs",
  "tests/browser/creator-library-v6-harness/fixtures.tsx",
]) {
  report.sourceHashes[file] = createHash("sha256")
    .update(await readFile(path.join(source, file)))
    .digest("hex");
}
const reportFile = path.join(evidence, "report.json");
await writeFile(reportFile, JSON.stringify(report, null, 2));
const { chromium, expect } = requireDeps("@playwright/test");
const creatorId = "11111111-1111-4111-8111-111111111111";
const ready = (page) =>
  expect(page.getByRole("heading", { name: "Content Library", exact: true })).toBeVisible();
const item = (page, id) => page.locator(`[data-post-id="${id}"]`);
async function assertLibraryBounds(page, stage) {
  const measurement = await page.locator(".cl-workspace").evaluate((workspace) => {
    const box = (el) => {
      const { left, right, width, height } = el.getBoundingClientRect();
      return { left, right, width, height };
    };
    const label = (el) => el.id || el.getAttribute("aria-label") || `${el.tagName}.${el.className}`;
    const selectors =
      ".cl-header, .cl-header h1, .cl-header-actions, .cl-header-actions a, .cl-header-actions button, .cl-search, .cl-search input, .cl-view, .cl-view button, .cl-filters, .cl-review select, .cl-items, .cl-item, .cl-thumbnail, .cl-item-body, .cl-item-actions, .cl-item-actions a, .cl-item-actions button";
    const targets = [workspace, ...workspace.querySelectorAll(selectors)].map((el) => {
      let left = 0,
        right = innerWidth;
      const ancestors = [];
      for (let ancestor = el.parentElement; ancestor; ancestor = ancestor.parentElement) {
        const rect = box(ancestor),
          style = getComputedStyle(ancestor);
        const clipping = ["hidden", "clip", "auto", "scroll"].includes(style.overflowX);
        if (clipping) {
          const visibleLeft = rect.left + ancestor.clientLeft;
          left = Math.max(left, visibleLeft);
          right = Math.min(right, visibleLeft + ancestor.clientWidth);
        }
        ancestors.push({
          element: label(ancestor),
          ...rect,
          clipping,
          overflowX: style.overflowX,
          scrollLeft: ancestor.scrollLeft,
        });
      }
      const rect = box(el);
      return {
        element: label(el),
        ...rect,
        allowedLeft: left,
        allowedRight: right,
        ancestors,
        contained:
          rect.width > 0 && rect.height > 0 && rect.left >= left - 1 && rect.right <= right + 1,
      };
    });
    const main = workspace.closest("main");
    return {
      viewportWidth: innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      main: {
        ...box(main),
        scrollLeft: main.scrollLeft,
        cssWidth: getComputedStyle(main).width,
        minWidth: getComputedStyle(main).minWidth,
      },
      targets,
    };
  });
  (report.layoutMeasurements ||= []).push({
    width: page.viewportSize().width,
    stage,
    ...measurement,
  });
  assert(
    measurement.main.left >= -1 && measurement.main.right <= measurement.viewportWidth + 1,
    `Main must fit the viewport: ${JSON.stringify(measurement.main)}`
  );
  const clipped = measurement.targets.filter((target) => !target.contained);
  assert.deepEqual(
    clipped,
    [],
    `Controls/cards must fit viewport and every clipping ancestor at ${stage}`
  );
}
async function captureDeleteState(page, state) {
  const width = page.viewportSize().width;
  const screenshot = `${width}-layout-delete-${state}.png`;
  await expect(page.getByRole("alertdialog")).toBeVisible();
  // Measure settled controls after the Radix entrance scale animation.
  await page.getByRole("alertdialog").evaluate(async (dialog) => {
    await Promise.all(dialog.getAnimations().map((animation) => animation.finished));
  });
  const geometry = await page.getByRole("alertdialog").evaluate((dialog) => {
    const { left, right, top, bottom } = dialog.getBoundingClientRect();
    const focused = document.activeElement;
    return {
      left,
      right,
      top,
      bottom,
      viewportWidth: innerWidth,
      viewportHeight: innerHeight,
      focusWithin: dialog.contains(focused),
      focusLabel: focused?.textContent?.trim(),
      targets: [...dialog.querySelectorAll("button")].map((el) => {
        const rect = el.getBoundingClientRect();
        return { left: rect.left, right: rect.right, width: rect.width, height: rect.height };
      }),
    };
  });
  assert(
    geometry.left >= 0 &&
      geometry.right <= geometry.viewportWidth &&
      geometry.top >= 0 &&
      geometry.bottom <= geometry.viewportHeight,
    JSON.stringify(geometry)
  );
  assert(geometry.focusWithin, JSON.stringify(geometry));
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByRole("button", { name: "Delete", exact: true })).toHaveCSS(
    "color",
    "rgb(16, 17, 20)"
  );
  if (state === "failed") await expect(dialog.getByRole("alert")).toBeFocused();
  assert(
    geometry.targets.every(
      (target) =>
        target.left >= geometry.left &&
        target.right <= geometry.right &&
        target.width >= 44 &&
        target.height >= 44
    ),
    JSON.stringify(geometry)
  );
  await page.screenshot({
    path: path.join(evidence, screenshot),
    fullPage: false,
    animations: "disabled",
  });
  (report.dialogScreenshots ||= []).push({ width, state, screenshot, geometry });
}
const cases = [
  [
    "archive-roundtrip",
    { archiveMode: "success" },
    async (page) => {
      const paid = item(page, "paid");
      const dialog = page.getByRole("alertdialog");
      const archive = paid.getByRole("button", { name: "Archive Paid portrait" });
      await expect(item(page, "subscriber").getByRole("button", { name: /Archive/ })).toHaveCount(
        0
      );
      await archive.click();
      await expect(dialog).toContainText("Existing buyers keep access");
      await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(archive).toBeFocused();
      await page.keyboard.press("Enter");
      await dialog.getByRole("button", { name: "Archive", exact: true }).click();
      await expect(page.getByText("Post archived.", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Archived", exact: true }).click();
      await expect(page.getByTestId("creator-post-list-item")).toHaveCount(1);
      await expect(paid.getByRole("link", { name: /Edit/ })).toHaveCount(0);
      await expect(paid.getByRole("button", { name: /Delete/ })).toHaveCount(0);
      await expect(paid).toContainText("Archived · Dec 21, 2026");
      await assertLibraryBounds(page, "archive");
      await paid.getByRole("button", { name: "Restore Paid portrait" }).click();
      await dialog.getByRole("button", { name: "Restore", exact: true }).click();
      await expect(page.getByText("Post restored.", { exact: true })).toBeVisible();
      await expect(paid).toHaveCount(0);
      await page.getByRole("button", { name: "Clear filters" }).click();
      await expect(archive).toBeVisible();
      await expect(paid.getByRole("link", { name: /Edit/ })).toBeVisible();
    },
  ],
  ...["conflict", "bad-receipt", "hold"].map((archiveMode) => [
    "archive-" + archiveMode,
    { archiveMode },
    async (page) => {
      const dialog = page.getByRole("alertdialog");
      const button = item(page, "paid").getByRole("button", { name: "Archive Paid portrait" });
      await button.click();
      await dialog.getByRole("button", { name: "Archive", exact: true }).click();
      if (archiveMode === "hold") {
        await expect(dialog.getByRole("button", { name: "Saving…" })).toBeDisabled();
        await page.keyboard.press("Escape");
        await expect(dialog).toBeVisible();
        await page.evaluate(() => window.libraryFixture.switchIdentity("second"));
        await expect(item(page, "second")).toBeVisible();
        await page.evaluate(() => window.libraryFixture.releases.shift()());
        await expect(dialog).toHaveCount(0);
        await expect(page.getByText("Post archived.", { exact: true })).toHaveCount(0);
        await expect(item(page, "paid")).toHaveCount(0);
      } else {
        await expect(dialog.getByRole("alert")).toBeFocused();
        await dialog.getByRole("button", { name: "Reload library" }).click();
        await expect(dialog).toHaveCount(0);
        await expect(button).toBeVisible();
        assert.equal(
          await page.evaluate(
            () => window.libraryFixture.requests.filter((r) => r.method === "GET").length
          ),
          2
        );
        if (archiveMode === "conflict") {
          await button.click();
          await dialog.getByRole("button", { name: "Archive", exact: true }).click();
          await expect(page.getByText("Post archived.", { exact: true })).toBeVisible();
          await expect(
            item(page, "paid").getByRole("button", { name: "Restore Paid portrait" })
          ).toBeVisible();
        }
      }
    },
  ]),
  [
    "review-retry",
    { paged: true },
    async (page) => {
      const rows = page.getByTestId("creator-post-list-item");
      const download = page.getByRole("button", { name: "Export", exact: true });
      await expect(rows).toHaveCount(24);
      await page.evaluate(() => (window.libraryFixture.listStatus = 403));
      await download.click();
      await expect(
        page.getByRole("alert", { name: "Content library temporarily unavailable" })
      ).toBeVisible();
      await expect(download).toBeDisabled();
      await expect(rows).toHaveCount(0);
      assert.equal(await page.evaluate(() => window.libraryFixture.exports.length), 0);
      await page.evaluate(() => (window.libraryFixture.listStatus = 200));
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(rows).toHaveCount(24);
      await download.click();
      await expect.poll(() => page.evaluate(() => window.libraryFixture.exports.length)).toBe(1);
      const text = await page.evaluate(() => window.libraryFixture.exports[0]);
      assert.equal(text.split("\n").length, 26);
      assert(text.includes("Final portrait") && text.includes("Page one 0"));
      await page.getByRole("combobox", { name: "Review status" }).selectOption("approved");
      await expect(rows).toHaveCount(1);
    },
  ],
  [
    "review-search",
    { paged: true },
    async (page) => {
      const rows = page.getByTestId("creator-post-list-item");
      await expect(rows).toHaveCount(24);
      await page.getByRole("searchbox", { name: "Search your content" }).fill("Final portrait");
      await expect(item(page, "last")).toBeVisible();
      await expect(rows).toHaveCount(1);
      assert.equal(await page.evaluate(() => window.libraryFixture.requests.length), 2);
    },
  ],

  [
    "review-pages",
    { paged: true },
    async (page) => {
      const rows = page.getByTestId("creator-post-list-item");
      await expect(rows).toHaveCount(24);
      assert.equal(await page.evaluate(() => window.libraryFixture.requests.length), 1);
      await page.getByRole("button", { name: "Show more posts" }).focus();
      await page.keyboard.press("Enter");
      await expect(rows).toHaveCount(25);
      await expect(item(page, "last")).toBeFocused();
      await expect(item(page, "last")).toHaveCSS("outline-style", "solid");
      await page.keyboard.press("Tab");
      await expect(
        item(page, "last").getByRole("link", { name: "Edit Final portrait" })
      ).toBeFocused();
      const control = page.getByRole("combobox", { name: "Review status" });
      await control.selectOption("approved");
      await expect(rows).toHaveCount(1);
      await expect(item(page, "last")).toContainText("Final portrait");
      await page.getByRole("button", { name: "Free", exact: true }).click();
      await expect(rows).toHaveCount(0);
      await page.getByRole("button", { name: "Clear filters" }).click();
      await expect(control).toHaveValue("all");
      await page.getByRole("searchbox", { name: "Search your content" }).fill("Final portrait");
      await expect(rows).toHaveCount(1);
      await page.getByRole("button", { name: "Export", exact: true }).click();
      await expect.poll(() => page.evaluate(() => window.libraryFixture.exports.length)).toBe(1);
      const csv = await page.evaluate(() => window.libraryFixture.exports[0]);
      assert(
        csv.includes("Final portrait") && csv.includes("Approved") && !csv.includes("Page one")
      );
      assert.equal(await page.evaluate(() => window.libraryFixture.requests.length), 2);
    },
  ],
  [
    "editor-layout",
    { editor: true, realUpload: true },
    async (page) => {
      const editor = page.locator(".post-editor");
      await expect(editor.getByRole("heading", { name: "New post" })).toBeVisible();
      const caption = editor.getByLabel("Caption", { exact: true });
      await expect(editor.getByTestId("file-input")).toHaveCount(1);
      await expect(editor.getByRole("button", { name: /Click or drag files/ })).toBeVisible();
      await caption.fill("A new post");
      assert((await caption.boundingBox()).height >= 100);
      const media = await editor.getByTestId("upload-zone").boundingBox();
      assert(media.y < (await caption.boundingBox()).y);
      const trigger = editor.getByRole("button", { name: "Discard & Exit" });
      await trigger.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("alertdialog");
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Keep editing" })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
      await expect(caption).toHaveValue("A new post");
      const publish = editor.locator('[data-testid^="submit-button"]:visible');
      await expect(publish).toHaveCount(1);
      await editor.getByRole("radio", { name: /Pay Per View/ }).check();
      const price = editor.getByLabel("Unlock price (USD)");
      await price.fill("1.999");
      await expect(price).toHaveAttribute("aria-invalid", "true");
      await expect(publish).toBeDisabled();
      await editor.getByRole("button", { name: "$4.99", exact: true }).click();
      await expect(price).toHaveValue("4.99");
      await expect(publish).toHaveText("Publish · $4.99");
      await expect(publish).toBeEnabled();
      await expect(editor.getByTestId("new-post-alpha-notice")).toBeVisible();
      const layout = await editor.evaluate((el) => ({
        over: [el, ...el.querySelectorAll(".pe-block,.pe-heading,.pe-prices")].some(
          (e) => e.scrollWidth > e.clientWidth + 1
        ),
        fixed: [...el.querySelectorAll("button")].some(
          (b) => getComputedStyle(b).position === "fixed"
        ),
        targets: [...el.querySelectorAll(".pe-prices button,.pe-publish,.pe-draft button")]
          .filter((b) => b.offsetWidth)
          .every((b) => b.offsetHeight >= 44),
      }));
      assert.deepEqual(layout, { over: false, fixed: false, targets: true });
      await publish.scrollIntoViewIfNeeded();
      await expect(publish).toBeInViewport();
      const postCount = () =>
        page.evaluate(
          () =>
            window.libraryFixture.requests.filter(
              (r) => r.method === "POST" && r.path === "/api/posts"
            ).length
        );
      await editor.getByTestId("post-title").press("Enter");
      await price.press("Enter");
      await expect(publish).toBeEnabled();
      assert.equal(await postCount(), 0);
      await publish.focus();
      await page.keyboard.press("Enter");
      await expect.poll(postCount).toBe(1);
      await expect(publish).toBeDisabled();
      await page.evaluate(() => window.libraryFixture.releases.shift()());
      await expect
        .poll(() => page.evaluate(() => window.libraryFixture.routes))
        .toEqual(["/creator/studio/post/success?postId=22222222-2222-4222-8222-222222222222"]);
      assert.equal(await postCount(), 1);
    },
  ],
  ...["media", "missing"].map((mode) => [
    "draft-" + mode,
    { editor: true, realUpload: true, draftMode: mode },
    async (page) => {
      const text = page.getByTestId("post-content");
      const save = page.getByRole("button", { name: "Save draft", exact: true });
      const remove = page.getByRole("button", { name: "Remove photo.jpg" });
      if (mode === "missing") {
        await text.fill("Saved without attachments");
        await save.click();
        await expect(page.getByText("Draft saved.", { exact: true })).toBeVisible();
      }
      await text.fill("Attachment test");
      await page
        .getByTestId("file-input")
        .setInputFiles({ name: "photo.jpg", mimeType: "image/jpeg", buffer: Buffer.alloc(128) });
      await expect(remove).toBeVisible();
      await save.click();
      if (mode === "missing") {
        await expect(page.getByText(/Draft media is unavailable/)).toBeVisible();
        await expect(remove).toBeVisible();
        await expect(text).toHaveValue("Attachment test");
        await expect(save).toBeEnabled();
        await remove.click();
        await expect(remove).toHaveCount(0);
        await expect(page.getByText(/Draft media is unavailable/)).toHaveCount(0);
        await expect(page.getByText(/up to 24 hours/)).toHaveCount(0);
        await save.click();
        await expect(page.getByText("Draft saved.", { exact: true })).toBeVisible();
        return;
      }
      await expect(page.getByText("Draft saved.", { exact: true })).toBeVisible();
      await expect(save).toBeDisabled();
      await page.evaluate(() => window.libraryFixture.remount());
      await expect
        .poll(() => page.evaluate(() => window.libraryFixture.requests.map((r) => r.method)))
        .toEqual(["PUT", "GET"]);
      await expect(text).toHaveValue("Attachment test");
      await expect(remove).toBeVisible();
      await remove.click();
      await expect(remove).toHaveCount(0);
      await expect(page.getByText(/up to 24 hours/)).toBeVisible();
      await expect(page.getByText("Unsaved changes", { exact: true })).toBeVisible();
      await page.evaluate(() => window.libraryFixture.remount());
      await expect(remove).toBeVisible();
      await remove.click();
      await save.click();
      await expect(page.getByText("Draft saved.", { exact: true })).toBeVisible();
      await page.evaluate(() => window.libraryFixture.remount());
      await expect
        .poll(() => page.evaluate(() => window.libraryFixture.requests.map((r) => r.method)))
        .toEqual(["PUT", "GET", "GET", "PUT", "GET"]);
      await expect(text).toHaveValue("Attachment test");
      await expect(remove).toHaveCount(0);
    },
  ]),
  [
    "draft-save",
    { editor: true, draftMode: "new" },
    async (page) => {
      const text = page.getByTestId("post-content");
      const save = page.getByRole("button", { name: "Save draft" });
      await expect(save).toBeDisabled();
      await text.fill("First private copy");
      const search = page.getByRole("searchbox", { name: "Search available tags" });
      await search.fill("unknown");
      await search.press("Enter");
      await expect(page.getByText("No matching tags available.")).toBeVisible();
      await search.fill("travel");
      await search.press("Enter");
      await expect(page.getByRole("button", { name: "Remove tag Travel" })).toBeVisible();
      await save.click();
      await expect(page.getByText("Draft saved.", { exact: true })).toBeVisible();
      await text.fill("Revised private copy");
      await save.click();
      await expect(page.getByText("Draft saved.", { exact: true })).toBeVisible();
      await page.evaluate(() => window.libraryFixture.remount());
      await expect
        .poll(() => page.evaluate(() => window.libraryFixture.requests.map((r) => r.method)))
        .toEqual(["PUT", "PUT", "GET"]);
      await expect(text).toHaveValue("Revised private copy");
      await expect(page.getByText(/1\/5 tags/)).toBeVisible();
      await text.fill("Media copy");
      await page.getByText("Add fixture media").click();
      await expect(save).toBeDisabled();
      await expect(page.getByText(/cannot store media/)).toBeVisible();
    },
  ],
  [
    "draft-history",
    { editor: true, draftMode: "new" },
    async (page) => {
      await page.evaluate(() => history.pushState({ editor: true }, "", "/creator/new-post"));
      const text = page.getByTestId("post-content");
      await text.fill("Dirty copy");
      for (const leave of [false, true]) {
        const confirmation = page.waitForEvent("dialog", { timeout: 5000 }).then(async (dialog) => {
          assert.equal(dialog.type(), "confirm");
          if (leave) await dialog.accept();
          else await dialog.dismiss();
        });
        await page.evaluate(() => history.back());
        await confirmation;
        await expect(page).toHaveURL(leave ? /studio\/post\/list$/ : /creator\/new-post$/);
        if (!leave) await expect(text).toHaveValue("Dirty copy");
      }
    },
  ],
  [
    "draft-conflict",
    { editor: true, draftMode: "conflict" },
    async (page) => {
      const text = page.getByTestId("post-content");
      await text.fill("Keep my edits");
      await page.getByRole("button", { name: "Save draft" }).click();
      await expect(page.getByText(/already exists/)).toBeVisible();
      const confirmation = page.waitForEvent("dialog").then(async (dialog) => {
        assert.equal(dialog.type(), "confirm");
        await dialog.dismiss();
      });
      await page.getByRole("link", { name: "Back to Studio", exact: true }).first().click();
      await confirmation;
      await expect(text).toHaveValue("Keep my edits");
    },
  ],
  [
    "draft-restore",
    { editor: true, draftMode: "saved" },
    async (page) => {
      await expect(page.getByTestId("price-input")).toHaveValue("12.34");
      await expect(page.getByTestId("post-content")).toHaveValue("Sensitive text");
      await expect(page.locator("#title")).toHaveValue("My private copy");
    },
  ],
  [
    "draft-stale",
    { editor: true, draftMode: "stale" },
    async (page) => {
      await expect(page.getByText(/draft could not be opened/)).toBeVisible();
      await expect(page.getByTestId("post-content")).toHaveCount(0);
    },
  ],
  [
    "draft-switch",
    { editor: true, draftMode: "hold" },
    async (page) => {
      await expect.poll(() => page.evaluate(() => window.libraryFixture.releases.length)).toBe(1);
      await page.evaluate(() => window.libraryFixture.switchIdentity("fan"));
      await expect(page.getByText(/New Creator approvals are currently unavailable/)).toBeVisible();
      await page.evaluate(() => window.libraryFixture.releases.shift()());
      await expect(page.getByTestId("post-content")).toHaveCount(0);
      await expect(page.getByText("Sensitive text")).toHaveCount(0);
    },
  ],
  [
    "draft-library",
    { draftMode: "media" },
    async (page) => {
      const button = page.getByRole("button", { name: "Private draft", exact: true });
      await button.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("link", { name: "Continue editing" })).toHaveAttribute(
        "href",
        "/creator/new-post?draft=22222222-2222-4222-8222-222222222222"
      );
      await expect(page.getByText("1 attachment", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Delete draft", exact: true }).click();
      await expect(page.getByRole("alertdialog")).toContainText("up to 24 hours");
      const confirmDelete = page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Delete", exact: true });
      await page.mouse.move(0, 0);
      await expect(confirmDelete).toHaveCSS("color", "rgb(16, 17, 20)");
      await expect(confirmDelete).toHaveCSS("background-color", "rgb(244, 242, 239)");
      await confirmDelete.hover();
      await expect(confirmDelete).toHaveCSS("background-color", "rgb(222, 219, 215)");
      await expect(confirmDelete).toHaveCSS("color", "rgb(16, 17, 20)");
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Delete", exact: true })
        .click();
      await expect(page.getByText(/Draft deleted/)).toBeVisible();
    },
  ],
  [
    "editor-switch",
    { editor: true },
    async (page) => {
      const text = page.getByTestId("post-content");
      await text.fill("A private draft");
      await page.getByRole("button", { name: "Add tag Travel" }).click();
      await page.getByText("Add fixture media").click();
      await expect(page.getByText(/1 file\(s\) uploaded/)).toBeVisible();
      await expect(page.getByText(/1\/5 tags/)).toBeVisible();
      await page.locator('button[data-testid^="submit-button"]:visible').first().click();
      await expect.poll(() => page.evaluate(() => window.libraryFixture.releases.length)).toBe(1);
      await page.evaluate(() => window.libraryFixture.switchIdentity("second"));
      await expect(text).toHaveValue("");
      await expect(page.getByText(/0\/5 tags/)).toBeVisible();
      await expect(page.getByText(/file\(s\) uploaded/)).toHaveCount(0);
      await text.fill("B private draft");
      await page.evaluate(() => window.libraryFixture.releases.shift()());
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      );
      await expect(text).toHaveValue("B private draft");
      assert.deepEqual(await page.evaluate(() => window.libraryFixture.routes), []);
      assert.equal(await page.evaluate(() => window.libraryFixture.requests.length), 1);
      await page.evaluate(() => window.libraryFixture.switchIdentity("fan"));
      await expect(text).toHaveCount(0);
      await expect(page.getByText(/New Creator approvals are currently unavailable/)).toBeVisible();
    },
  ],
  [
    "receipt",
    { receipt: "pending" },
    async (page) => {
      const heading = (name) => page.getByRole("heading", { name, exact: true });
      const copy = page.getByRole("button", { name: "Copy post link" });
      const refresh = page.getByRole("button", { name: "Refresh status" });
      await expect(heading("Pending review")).toBeVisible();
      await expect(copy).toHaveCount(0);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.evaluate(() => {
        window.libraryFixture.listStatus = 503;
      });
      await refresh.focus();
      await page.keyboard.press("Enter");
      await expect(heading("Review status unavailable")).toBeVisible();
      await expect(copy).toHaveCount(0);
      await page.evaluate(() => {
        window.libraryFixture.listStatus = 200;
        window.libraryFixture.receipt = "rejected";
      });
      await refresh.click();
      await expect(heading("Not approved")).toBeVisible();
      await expect(page.getByRole("link", { name: "Edit post" })).toBeVisible();
      await expect(copy).toHaveCount(0);
      await page.evaluate(() => {
        window.libraryFixture.receipt = "approved";
      });
      await refresh.click();
      await expect(heading("Approved")).toBeVisible();
      await expect(copy).toBeVisible();
      await page.evaluate(() => window.libraryFixture.switchIdentity("second"));
      await expect(heading("Review status unavailable")).toBeVisible();
      await expect(copy).toHaveCount(0);
      await page.evaluate(() => {
        window.libraryFixture.receipt = "pending";
        window.libraryFixture.switchIdentity("creator");
      });
      await expect(heading("Pending review")).toBeVisible();
    },
  ],
  [
    "layout-filter-export",
    {},
    async (page) => {
      await ready(page);
      await expect(page.getByTestId("creator-post-list-item")).toHaveCount(5);
      await expect(item(page, "paid").getByText("Pending review")).toBeVisible();
      const review = page.getByRole("combobox", { name: "Review status" });
      await review.focus();
      await page.keyboard.press("ArrowDown");
      await expect(review).toHaveValue("pending");
      await expect(page.getByTestId("creator-post-list-item")).toHaveCount(1);
      await expect(item(page, "paid")).toBeVisible();
      await review.selectOption("rejected");
      await expect(item(page, "zero")).toBeVisible();
      await expect(item(page, "unknown")).toHaveCount(0);
      await review.selectOption("all");
      await expect(page.getByTestId("creator-post-list-item")).toHaveCount(5);
      await assertLibraryBounds(page, "initial-grid");
      const metrics = await page.locator(".cl-workspace").evaluate((element) => ({
        overflow: document.documentElement.scrollWidth > innerWidth,
        targets: [...element.querySelectorAll("button, a, input, select")]
          .map((el) => el.getBoundingClientRect())
          .filter((rect) => rect.height > 0)
          .map(({ width, height }) => ({ width, height })),
      }));
      assert(!metrics.overflow, JSON.stringify(metrics));
      assert(
        metrics.targets.every(({ width, height }) => width >= 44 && height >= 44),
        JSON.stringify(metrics)
      );
      await expect(item(page, "zero")).toContainText("$0.00");
      await expect(item(page, "zero")).toContainText("0 likes");
      await expect(item(page, "unknown")).toContainText("Price unavailable");
      await expect(item(page, "unknown")).toContainText("— likes");
      await expect(item(page, "unknown")).toContainText("Date unavailable");
      await expect(item(page, "unknown")).toContainText("Media unavailable.");
      await expect(item(page, "unknown").locator("img, video")).toHaveCount(0);
      await expect(page.locator(".cl-workspace")).not.toContainText(
        /Published|VIP|Peeks|unlocks|net revenue/
      );
      await expect(
        item(page, "paid").getByRole("link", { name: "Edit Paid portrait" })
      ).toHaveAttribute("href", "/creator/studio/post/edit/paid");
      await expect(
        item(page, "paid").getByRole("link", { name: "View Paid portrait" })
      ).toHaveAttribute("href", "/posts/paid");
      await page.getByRole("button", { name: "List view" }).click();
      await expect(page.getByTestId("creator-post-list")).toHaveClass(/cl-list/);
      await assertLibraryBounds(page, "list-view");
      await page.getByRole("button", { name: "Grid view" }).focus();
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("creator-post-list")).toHaveClass(/cl-grid/);
      await assertLibraryBounds(page, "keyboard-grid");
      await page.getByRole("button", { name: "Subscribers", exact: true }).click();
      await expect(page.getByTestId("creator-post-list-item")).toHaveCount(1);
      await page
        .getByRole("button", { name: "All", exact: false })
        .filter({ hasText: "All" })
        .click();
      await page.getByRole("searchbox", { name: "Search your content" }).fill("no matching post");
      await expect(page.getByRole("heading", { name: "No content found" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Export", exact: true })).toBeDisabled();
      await page.getByRole("button", { name: "Clear filters" }).click();
      await expect(page.getByTestId("creator-post-list-item")).toHaveCount(5);
      await page.getByRole("button", { name: "Export", exact: true }).click();
      await expect.poll(() => page.evaluate(() => window.libraryFixture.exports.length)).toBe(1);
      const csv = await page.evaluate(() => window.libraryFixture.exports[0]);
      assert(csv.includes(`"'=HYPERLINK(""https://untrusted.invalid"")"`), csv);
      assert(csv.includes('"$0.00","0"'), csv);
      assert(csv.includes('"Price unavailable","—","Date unavailable"'), csv);
      await assertLibraryBounds(page, "after-export");
      const deleteOpener = page.getByRole("button", { name: "Delete Paid portrait", exact: true });
      await deleteOpener.click();
      const dialog = page.getByRole("alertdialog");
      await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
      await captureDeleteState(page, "open");
      await page.evaluate(() => {
        window.libraryFixture.deleteStatus = 503;
        window.libraryFixture.deleteSuccess = false;
      });
      await dialog.getByRole("button", { name: "Delete", exact: true }).click();
      await expect(dialog.getByRole("alert")).toContainText("Your post is still in the library");
      await expect(item(page, "paid")).toHaveCount(1);
      await captureDeleteState(page, "failed");
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(deleteOpener).toBeFocused();
      await expect(page.getByTestId("creator-post-list-item")).toHaveCount(5);
      await assertLibraryBounds(page, "after-delete-cancel");
    },
  ],
  [
    "load-error-retry",
    { listStatus: 503 },
    async (page) => {
      await expect(
        page.getByRole("alert", { name: "Content library temporarily unavailable" })
      ).toBeVisible();
      await expect(page.getByRole("heading", { name: "No content found" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Export", exact: true })).toBeDisabled();
      await page.evaluate(() => {
        window.libraryFixture.listStatus = 200;
      });
      await page.getByRole("button", { name: "Try again", exact: true }).click();
      await expect(page.getByTestId("creator-post-list-item")).toHaveCount(5);
    },
  ],
  [
    "malformed-response-retry",
    { malformed: true },
    async (page) => {
      await expect(page.getByRole("alert")).toContainText(
        "Content library temporarily unavailable"
      );
      await page.evaluate(() => {
        window.libraryFixture.malformed = false;
      });
      await page.getByRole("button", { name: "Try again", exact: true }).click();
      await expect(page.getByTestId("creator-post-list-item")).toHaveCount(5);
    },
  ],
  [
    "successful-empty",
    { empty: true },
    async (page) => {
      await expect(page.getByRole("heading", { name: "No content found" })).toBeVisible();
      await expect(
        page.getByText("Create your first post to get started", { exact: true })
      ).toBeVisible();
      await expect(page.getByRole("alert")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Export", exact: true })).toBeDisabled();
    },
  ],
  [
    "delete-cancel-keyboard-focus",
    {},
    async (page) => {
      await expect(item(page, "paid")).toBeVisible();
      const opener = page.getByRole("button", { name: "Delete Paid portrait", exact: true });
      await opener.click();
      const dialog = page.getByRole("alertdialog");
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(dialog.getByRole("button", { name: "Delete", exact: true })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
      await opener.click();
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(opener).toBeFocused();
      assert(
        !(await page.evaluate(() => window.libraryFixture.requests)).some(
          (request) => request.method === "DELETE"
        )
      );
    },
  ],
  [
    "delete-acknowledgement-failure-inflight-retry",
    { deleteStatus: 503, deleteSuccess: true },
    async (page) => {
      await expect(item(page, "paid")).toBeVisible();
      await page.getByRole("button", { name: "Delete Paid portrait", exact: true }).click();
      const dialog = page.getByRole("alertdialog");
      await dialog.getByRole("button", { name: "Delete", exact: true }).click();
      await expect(dialog.getByRole("alert")).toContainText("Your post is still in the library");
      await expect(item(page, "paid")).toHaveCount(1);
      await page.evaluate(() => {
        window.libraryFixture.deleteStatus = 200;
        window.libraryFixture.holdDelete = true;
      });
      await dialog.getByRole("button", { name: "Delete", exact: true }).click();
      await expect(dialog.getByRole("button", { name: "Deleting…", exact: true })).toBeDisabled();
      await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeDisabled();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeVisible();
      await expect.poll(() => page.evaluate(() => window.libraryFixture.releases.length)).toBe(1);
      assert.equal(
        (await page.evaluate(() => window.libraryFixture.requests)).filter(
          (request) => request.method === "DELETE"
        ).length,
        2
      );
      await page.evaluate(() => {
        window.libraryFixture.holdDelete = false;
        window.libraryFixture.releases.shift()();
      });
      await expect(dialog).toHaveCount(0);
      await expect(item(page, "paid")).toHaveCount(0);
      await expect(
        page.getByRole("heading", { name: "Content Library", exact: true })
      ).toBeFocused();
      await expect(page.getByTestId("creator-post-list-item")).toHaveCount(4);
    },
  ],
  [
    "obsolete-owner-response",
    { holdList: true },
    async (page) => {
      await expect(
        page.getByRole("status").filter({ hasText: "Loading content library" })
      ).toBeVisible();
      await expect.poll(() => page.evaluate(() => window.libraryFixture.releases.length)).toBe(1);
      await page.evaluate(() => {
        window.libraryFixture.holdList = false;
        window.libraryFixture.switchIdentity("second");
      });
      await expect(item(page, "second")).toBeVisible();
      await page.evaluate(() => window.libraryFixture.releases.shift()());
      await expect(item(page, "second")).toBeVisible();
      await expect(item(page, "paid")).toHaveCount(0);
    },
  ],
  ...[
    ["fan", "/home"],
    ["guest", "/auth"],
  ].map(([identity, destination]) => [
    `${identity}-role-boundary`,
    { identity },
    async (page) => {
      await expect
        .poll(() => page.evaluate(() => window.libraryFixture.routes))
        .toContain(destination);
      await expect(page.getByTestId("creator-post-list-item")).toHaveCount(0);
      assert.equal((await page.evaluate(() => window.libraryFixture.requests)).length, 0);
    },
  ]),
];
const availableCases = [390, 1440, 320, 375, 430, 768].flatMap((width) =>
  ([390, 1440].includes(width)
    ? cases
    : cases.filter(
        ([name]) =>
          name === "layout-filter-export" || name === "receipt" || name === "editor-layout"
      )
  ).map(([name, config, run]) => ({ key: `${width}/${name}`, width, name, config, run }))
);
const args = process.argv.slice(2);
assert(
  args.every((arg) => arg === "--compile-only" || arg.startsWith("--case=")),
  "Use exact --case=<width>/<name> or --compile-only"
);
const keys = args.filter((arg) => arg.startsWith("--case=")).map((arg) => arg.slice(7));
assert(new Set(keys).size === keys.length, "Duplicate selectors");
for (const key of keys)
  assert(
    availableCases.some((entry) => entry.key === key),
    `Unknown or empty selector: ${JSON.stringify(key)}`
  );
const selectedCases = keys.length
  ? availableCases.filter((entry) => keys.includes(entry.key))
  : availableCases;
assert(selectedCases.length > 0);
report.selectedCases = selectedCases.map((entry) => entry.key);
await writeFile(reportFile, JSON.stringify(report, null, 2));
if (args.includes("--compile-only")) {
  console.log(
    JSON.stringify({
      status: "COMPILE_OK",
      browserStatus: "NOTRUN",
      sourceSha,
      selectedCases: report.selectedCases,
    })
  );
  process.exit(0);
}
async function cssFiles(directory) {
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) result.push(...(await cssFiles(full)));
    else if (entry.name.endsWith(".css")) result.push(full);
  }
  return result;
}
const styles = process.env.QA_CSS_FILE
  ? [process.env.QA_CSS_FILE]
  : await cssFiles(path.join(deps, ".next/static"));
assert(styles.length, "Generated product CSS required");
const cssContents = await Promise.all(styles.map((file) => readFile(file, "utf8")));
const css =
  cssContents.join("\n") +
  bundle.outputFiles
    .filter((file) => file.path.endsWith(".css"))
    .map((file) => file.text)
    .join("\n");
report.cssSourceHashes = Object.fromEntries(
  styles.map((file, index) => [file, createHash("sha256").update(cssContents[index]).digest("hex")])
);
report.injectedCssSha256 = createHash("sha256").update(css).digest("hex");
await writeFile(path.join(evidence, "creator-library.css"), css);
report.cssFiles = styles;
await writeFile(reportFile, JSON.stringify(report, null, 2));
const browser = await chromium.launch({ headless: true }).catch(async (error) => {
  report.status = "BLOCKED";
  report.launchError = String(error);
  await writeFile(reportFile, JSON.stringify(report, null, 2));
  throw error;
});
try {
  for (const { width, name, config, run } of selectedCases) {
    const origin = config.editor ? "http://127.0.0.1:3208" : "http://library.fixture";
    const page = await browser.newPage({ viewport: { width, height: 1000 } });
    const pageErrors = [],
      networkRequests = [],
      unknownNetworkRequests = [];
    page.on("pageerror", (error) => pageErrors.push(String(error)));
    await page.addInitScript((config) => {
      window.libraryConfig = config;
    }, config);
    await page.route("**/*", async (route) => {
      const request = route.request(),
        url = new URL(request.url());
      const record = { url: request.url(), method: request.method(), type: request.resourceType() };
      networkRequests.push(record);
      if (
        request.method() === "GET" &&
        url.origin === origin &&
        !url.search &&
        url.pathname === "/creator/studio/post/list" &&
        request.resourceType() === "document"
      )
        return route.fulfill({
          contentType: "text/html",
          body: '<!doctype html><html lang="en" class="dark"><body><div id="root"></div></body></html>',
        });
      if (
        request.method() === "GET" &&
        url.origin === origin &&
        !url.search &&
        url.pathname === "/images/avatars/fan-default.jpg" &&
        request.resourceType() === "image"
      )
        return route.fulfill({
          contentType: "image/jpeg",
          body: await readFile(path.join(deps, "public/images/avatars/fan-default.jpg")),
        });
      if (
        ["media", "missing"].includes(config.draftMode) &&
        request.method() === "GET" &&
        url.origin === origin &&
        !url.search &&
        url.pathname === "/api/media/uploads/11111111-1111-4111-8111-111111111111" &&
        request.resourceType() === "image"
      )
        return route.fulfill({
          contentType: "image/jpeg",
          body: await readFile(path.join(deps, "public/images/avatars/fan-default.jpg")),
        });
      unknownNetworkRequests.push(record);
      return route.abort("blockedbyclient");
    });
    try {
      await page.goto(origin + "/creator/studio/post/list");
      if (config.editor && ["hold", "stale", "saved"].includes(config.draftMode)) {
        await page.evaluate(() =>
          history.replaceState(null, "", "?draft=22222222-2222-4222-8222-222222222222")
        );
      }
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: browserScript });
      await run(page);
      assert.deepEqual(pageErrors, [], "No page errors");
      assert.deepEqual(unknownNetworkRequests, [], "No unexpected browser requests");
      assert.deepEqual(
        await page.evaluate(() => window.libraryFixture.unknownRequests),
        [],
        "No unexpected fetch requests"
      );
      const screenshot = `${width}-${name}.png`;
      await page.screenshot({ path: path.join(evidence, screenshot), fullPage: true });
      report.cases.push({ width, name, status: "PASS", screenshot });
    } catch (error) {
      report.cases.push({ width, name, status: "FAIL", error: String(error), pageErrors });
      await page.screenshot({
        path: path.join(evidence, `${width}-${name}-failure.png`),
        fullPage: true,
      });
    } finally {
      const result = report.cases.at(-1);
      result.networkRequests = networkRequests;
      result.unknownNetworkRequests = unknownNetworkRequests;
      result.fixtureRequests = await page.evaluate(() => window.libraryFixture?.requests || []);
      result.unknownFixtureRequests = await page.evaluate(
        () => window.libraryFixture?.unknownRequests || []
      );
      if (unknownNetworkRequests.length || result.unknownFixtureRequests.length)
        result.status = "FAIL";
      await page.close();
    }
    await writeFile(reportFile, JSON.stringify(report, null, 2));
  }
  report.status = report.cases.every((entry) => entry.status === "PASS") ? "PASS" : "FAIL";
} finally {
  await browser.close();
  await writeFile(reportFile, JSON.stringify(report, null, 2));
}
console.log(
  JSON.stringify({
    status: report.status,
    cases: report.cases.length,
    failed: report.cases.filter((entry) => entry.status !== "PASS"),
    evidence,
  })
);
if (report.status !== "PASS") process.exitCode = 1;
