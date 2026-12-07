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
  process.env.QA_EVIDENCE_DIR || "/tmp/creator-profile-v6-browser-evidence"
);
const requireDeps = createRequire(path.join(deps, "package.json"));
const { build } = requireDeps(path.join(deps, "node_modules/.pnpm/node_modules/esbuild"));
await mkdir(evidence, { recursive: true });
const fixtureImports = new Set([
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
  outfile: path.join(evidence, "creator-profile.js"),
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
  "\n//# sourceURL=creator-profile-v6-harness.js\n";
await writeFile(path.join(evidence, "creator-profile.js"), browserScript);
assert(
  !/\bprocess\.env(?:\.|\[)/.test(browserScript),
  "Unexpected client environment reference in bundle"
);
await writeFile(path.join(evidence, "creator-profile.js"), browserScript);
const productSources = ["app/creator/[id]/page.tsx", "app/creator/[id]/creator-post-card.tsx"];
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
    "Real Creator profile, card, media reader and shared shell; synthetic Auth/API/wallet/router fixtures. Real SDK Auth/Storage integration remains BLOCKED.",
  sourceSha,
  clientDefines,
  bundleSha256: createHash("sha256").update(browserScript).digest("hex"),
  cases: [],
  sourceHashes: {},
};
for (const file of [
  ...productSources,
  "app/creator/[id]/creator-profile-v6.css",
  "components/page-shell.tsx",
  "components/ui/sonner.tsx",
  "styles/neutral-v6.css",
  "tests/browser/creator-profile-v6-harness/run.mjs",
  "tests/browser/creator-profile-v6-harness/fixtures.tsx",
  "tests/browser/creator-profile-v6-harness/granted-sample.webm",
  "public/images/avatars/creator-default.jpg",
  "public/images/avatars/fan-default.jpg",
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
  expect(page.getByRole("heading", { name: "Fixture Creator", exact: true })).toBeVisible();
const cases = [
  [
    "layout-keyboard-share-navigation",
    {},
    async (page) => {
      await ready(page);
      const layout = await page.locator(".cp-layout").evaluate((el) => ({
        width: el.getBoundingClientRect().width,
        viewport: innerWidth,
        overflow: document.documentElement.scrollWidth > innerWidth,
        background: getComputedStyle(el.closest(".creator-profile-v6")).backgroundColor,
        targets: [...el.querySelectorAll("button")]
          .filter((button) => button.getBoundingClientRect().height > 0)
          .map((button) => {
            const { width, height } = button.getBoundingClientRect();
            return { width, height };
          }),
      }));
      assert(!layout.overflow, JSON.stringify(layout));
      assert(layout.width <= layout.viewport);
      assert.equal(layout.background, "rgb(0, 0, 0)");
      assert(
        layout.targets.every(({ width, height }) => width >= 44 && height >= 44),
        JSON.stringify(layout)
      );
      const posts = page.getByRole("tab", { name: "Posts", exact: true });
      const about = page.getByRole("tab", { name: "About", exact: true });
      await posts.focus();
      await page.keyboard.press("ArrowRight");
      await expect(about).toBeFocused();
      await expect(about).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("heading", { name: "About Fixture Creator" })).toBeVisible();
      await page.keyboard.press("Home");
      await expect(posts).toBeFocused();
      await expect(page.getByTestId("creator-post-card")).toHaveCount(5);
      await page.getByRole("button", { name: "Photos", exact: true }).click();
      await expect(page.getByTestId("creator-post-card")).toHaveCount(2);
      await expect(page.getByRole("link", { name: /Free text/ })).toHaveCount(0);
      await page.getByRole("button", { name: "Videos", exact: true }).click();
      await expect(page.getByTestId("creator-post-card")).toHaveCount(2);
      await page.getByRole("button", { name: "All", exact: true }).click();
      await page.getByRole("button", { name: "Share profile", exact: true }).click();
      await expect
        .poll(() => page.evaluate(() => window.creatorFixture.copied))
        .toEqual([`http://creator.fixture/creator/${creatorId}`]);
      await expect(page.getByRole("link", { name: /Free text/ })).toHaveAttribute(
        "href",
        "/posts/free-text"
      );
      await expect(page.getByRole("link", { name: /Locked portrait/ })).toHaveAttribute(
        "href",
        "/posts/locked-price"
      );
      await page.getByRole("button", { name: "Report", exact: true }).click();
      await expect
        .poll(() => page.evaluate(() => window.creatorFixture.routes))
        .toContain(`/report?type=creator&id=${creatorId}`);
    },
  ],
  [
    "follow-failure-preserves-state-and-retry",
    { followStatus: 503 },
    async (page) => {
      await ready(page);
      const follow = page.getByRole("button", { name: "Follow this creator for free" });
      await follow.click();
      await expect(page.getByText("Follow failed. Try again.", { exact: true })).toBeVisible();
      await expect(follow).toBeEnabled();
      await expect(follow).toHaveAttribute("aria-pressed", "false");
      await expect(page.getByTestId("followers-count")).toContainText("0");
      await page.evaluate(() => {
        window.creatorFixture.followStatus = 200;
      });
      await follow.click();
      const following = page.getByRole("button", { name: "Unfollow this creator" });
      await expect(following).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId("followers-count")).toContainText("1");
      await page.evaluate(() => {
        window.creatorFixture.followStatus = 503;
      });
      await following.click();
      await expect(following).toBeEnabled();
      await expect(following).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId("followers-count")).toContainText("1");
    },
  ],
  [
    "locked-media-known-zero-unknown-price-and-existing-grant",
    {},
    async (page) => {
      await ready(page);
      await expect(page.getByTestId("creator-locked-media")).toHaveCount(3);
      const locked = page.getByRole("link", { name: /Locked portrait/ });
      await expect(locked).toContainText("Price unavailable");
      await expect(locked.locator("img, video, [style*='url']")).toHaveCount(0);
      await expect(page.getByRole("link", { name: /Zero price/ })).toContainText("$0.00");
      const granted = page.getByRole("link", { name: /Purchased video/ });
      await expect(granted).toContainText("Access available");
      await expect(granted.locator("video")).toHaveAttribute(
        "src",
        "/api/media/cccccccc-cccc-4ccc-8ccc-cccccccccccc"
      );
      const resources = await page.evaluate(() =>
        performance.getEntriesByType("resource").map((entry) => entry.name)
      );
      assert(
        !resources.some((url) => /aaaaaaaa|bbbbbbbb|dddddddd/.test(url)),
        JSON.stringify(resources)
      );
      await expect(page.getByTestId("subscribers-count")).toContainText("0");
      await expect(page.getByTestId("subscribe-button")).toBeEnabled();
      await page.getByTestId("subscribe-button").click();
      // Real alpha PaywallModal, public payment flags off. No wallet purchase is claimed.
      await expect(page.getByText(/coming soon/i).first()).toBeVisible();
      assert(
        !(await page.evaluate(() => window.creatorFixture.requests)).some(
          (r) => r.method === "POST" && /subscribe|unlock/.test(r.path)
        )
      );
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("subscribe-button")).toBeFocused();
    },
  ],
  [
    "unknown-counts-and-price",
    { unknown: true },
    async (page) => {
      await ready(page);
      await expect(page.getByTestId("followers-count")).toContainText("—");
      await expect(page.getByTestId("subscribers-count")).toContainText("—");
      await expect(page.getByTestId("subscribe-button")).toBeDisabled();
      await expect(page.getByText("Subscription price unavailable.")).toBeVisible();
      await expect(page.locator(".cp-layout")).not.toContainText(/\$9\.99|VIP|rating|Peeks/);
    },
  ],
  ...[404, 503].map((status) => [
    `creator-${status}-recovery`,
    { creatorStatus: status },
    async (page) => {
      await expect(
        page.getByRole("alert", {
          name: status === 404 ? "Creator Not Found" : "Unable to load creator",
        })
      ).toBeVisible();
      await expect(page.getByTestId("creator-post-card")).toHaveCount(0);
      await page.evaluate(() => {
        window.creatorFixture.creatorStatus = 200;
      });
      await page.getByRole("button", { name: "Try Again", exact: true }).click();
      await ready(page);
      assert.equal(
        (await page.evaluate(() => window.creatorFixture.requests)).filter(
          (request) => request.path === `/api/creator/${creatorId}`
        ).length,
        2
      );
    },
  ]),
  [
    "post-list-failure-and-retry",
    { postsStatus: 503 },
    async (page) => {
      await ready(page);
      await expect(page.getByRole("alert")).toContainText("Could not load posts");
      await expect(page.getByText("No posts yet", { exact: true })).toHaveCount(0);
      await page.evaluate(() => {
        window.creatorFixture.postsStatus = 200;
      });
      await page.getByRole("button", { name: "Retry posts" }).click();
      await expect(page.getByTestId("creator-post-card")).toHaveCount(5);
    },
  ],
];
const availableCases = [390, 1440, 320, 768].flatMap((width) =>
  ([390, 1440].includes(width)
    ? cases
    : cases.filter(([name]) => name === "layout-keyboard-share-navigation")
  ).map(([name, config, run]) => ({ key: `${width}/${name}`, width, name, config, run }))
);
const args = process.argv.slice(2);
assert(
  args.every((arg) => arg === "--compile-only" || arg.startsWith("--case=")),
  "Use --case=<width>/<exact-case-name> or --compile-only"
);
const selectedKeys = args.filter((arg) => arg.startsWith("--case=")).map((arg) => arg.slice(7));
assert(
  new Set(selectedKeys).size === selectedKeys.length,
  "Duplicate case selectors are not allowed"
);
for (const key of selectedKeys)
  assert(
    availableCases.some((entry) => entry.key === key),
    `Unknown or empty case selector: ${JSON.stringify(key)}`
  );
const selectedCases = selectedKeys.length
  ? availableCases.filter((entry) => selectedKeys.includes(entry.key))
  : availableCases;
assert(selectedCases.length > 0, "No cases selected");
report.selectedCases = selectedCases.map((entry) => entry.key);
await writeFile(reportFile, JSON.stringify(report, null, 2));
if (process.argv.includes("--compile-only")) {
  console.log(
    JSON.stringify({
      status: "COMPILE_OK",
      browserStatus: "NOTRUN",
      sourceSha,
      bundleBytes: bundle.outputFiles[0].contents.length,
      selectedCases: report.selectedCases,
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
await writeFile(path.join(evidence, "creator-profile.css"), css);
const browser = await chromium.launch({ headless: true });
try {
  for (const { width, name, config, run } of selectedCases) {
    const page = await browser.newPage({ viewport: { width, height: 1000 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.addInitScript((config) => {
      window.creatorConfig = config;
    }, config);
    const networkRequests = [];
    const unknownNetworkRequests = [];
    const staticAssets = new Map([
      [
        "/images/avatars/creator-default.jpg",
        path.join(source, "public/images/avatars/creator-default.jpg"),
      ],
      [
        "/images/avatars/fan-default.jpg",
        path.join(source, "public/images/avatars/fan-default.jpg"),
      ],
    ]);
    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const record = {
        url: request.url(),
        method: request.method(),
        resourceType: request.resourceType(),
      };
      networkRequests.push(record);
      const ownOrigin = url.origin === "http://creator.fixture" && !url.search && !url.hash;
      if (
        ownOrigin &&
        request.method() === "GET" &&
        url.pathname === `/creator/${creatorId}` &&
        request.resourceType() === "document"
      ) {
        return route.fulfill({
          contentType: "text/html",
          body: '<!doctype html><html lang="en" class="dark"><body><div id="root"></div></body></html>',
        });
      }
      if (
        ownOrigin &&
        request.method() === "GET" &&
        request.resourceType() === "image" &&
        staticAssets.has(url.pathname)
      ) {
        return route.fulfill({
          contentType: "image/jpeg",
          body: await readFile(staticAssets.get(url.pathname)),
        });
      }
      // Synthetic decoding sample at the exact granted gateway locator. This
      // tests native MediaAsset mounting, not real SDK/Storage acceptance.
      if (
        ownOrigin &&
        request.method() === "GET" &&
        request.resourceType() === "media" &&
        url.pathname === "/api/media/cccccccc-cccc-4ccc-8ccc-cccccccccccc"
      ) {
        return route.fulfill({
          contentType: "video/webm",
          body: await readFile(path.join(here, "granted-sample.webm")),
        });
      }
      unknownNetworkRequests.push(record);
      return route.abort("blockedbyclient");
    });
    try {
      await page.goto(`http://creator.fixture/creator/${creatorId}`);
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: browserScript });
      await run(page);
      assert.deepEqual(errors, [], "No browser page errors");
      assert.deepEqual(unknownNetworkRequests, [], "No unexpected browser network requests");
      assert.deepEqual(
        await page.evaluate(() => window.creatorFixture.unknownRequests),
        [],
        "No unexpected fetch fixture requests"
      );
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
        path: path.join(evidence, `${width}-${name}-failure.png`),
        fullPage: true,
      });
    } finally {
      const result = report.cases.at(-1);
      result.networkRequests = networkRequests;
      result.unknownNetworkRequests = unknownNetworkRequests;
      result.fixtureRequests = await page.evaluate(() => window.creatorFixture?.requests || []);
      result.unknownFixtureRequests = await page.evaluate(
        () => window.creatorFixture?.unknownRequests || []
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
