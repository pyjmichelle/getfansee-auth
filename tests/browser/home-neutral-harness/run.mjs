import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const source = path.resolve(process.env.QA_SOURCE_ROOT || process.cwd());
const deps = path.resolve(process.env.QA_DEPS_ROOT || source);
const evidence = process.env.QA_EVIDENCE_DIR || "/tmp/home-neutral-evidence";
const requireDeps = createRequire(path.join(deps, "package.json"));
const { build } = requireDeps(path.join(deps, "node_modules/.pnpm/node_modules/esbuild"));
const boundaries = new Set([
  "next/link",
  "next/navigation",
  "@/contexts/auth-context",
  "@/hooks/use-wallet-balance",
  "@/lib/auth",
  "@/lib/wallet",
  "@/lib/analytics",
  "@/lib/perf-client",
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
  define: {
    "process.env.NODE_ENV": '"development"',
    "process.env.NEXT_PUBLIC_TEST_MODE": '"false"',
    "process.env.NEXT_PUBLIC_CRYPTO_TOPUP_ENABLED": '"false"',
  },
  plugins: [
    {
      name: "declared-service-boundaries",
      setup(builder) {
        builder.onResolve({ filter: /^(next\/|@\/)/ }, ({ path: name }) => {
          if (boundaries.has(name)) return { path: path.join(here, "boundaries.tsx") };
          if (!name.startsWith("@/")) return;
          if (name.endsWith(".css")) return { path: name, namespace: "product-css" };
          const base = path.join(source, name.slice(2));
          const resolved = [
            base,
            `${base}.tsx`,
            `${base}.ts`,
            `${base}.js`,
            path.join(base, "index.tsx"),
            path.join(base, "index.ts"),
          ].find((candidate) => existsSync(candidate) && path.extname(candidate));
          assert(resolved, `Cannot resolve ${name}; sparse-add its source directory`);
          return { path: resolved };
        });
        builder.onLoad({ filter: /.*/, namespace: "product-css" }, () => ({
          contents: "",
          loader: "js",
        }));
      },
    },
  ],
});
await mkdir(evidence, { recursive: true });
const hash = (value) => createHash("sha256").update(value).digest("hex");
const neutral = await readFile(path.join(source, "styles/neutral-v6.css"), "utf8");
const report = {
  status: "NOTRUN",
  scope:
    "Real React/CSS component fixture; Auth/API/wallet/navigation fixtures; no real service acceptance",
  sourceSha: (
    await promisify(execFile)("git", ["rev-parse", "HEAD"], { cwd: source, encoding: "utf8" })
  ).stdout.trim(),
  neutralCssHash: hash(neutral),
  cases: [],
};
report.sourceHashes = Object.fromEntries(
  await Promise.all(
    [
      "app/home/components/HomeFeedClient.tsx",
      "components/nav-header.tsx",
      "components/ui/sonner.tsx",
      "components/page-shell.tsx",
      "components/wallet-balance-preview.tsx",
      "components/account-panel.tsx",
      "components/ui/sheet.tsx",
      "components/ui/dialog.tsx",
      "components/share-modal.tsx",
      "components/paywall-modal.tsx",
    ].map(async (file) => [file, hash(await readFile(path.join(source, file)))])
  )
);
const save = () => writeFile(path.join(evidence, "report.json"), JSON.stringify(report, null, 2));
await save();
if (process.argv.includes("--compile-only")) {
  console.log(
    JSON.stringify({
      status: "COMPILE_OK",
      browserStatus: "NOTRUN",
      bundleBytes: bundle.outputFiles[0].contents.length,
      evidence,
    })
  );
  process.exit(0);
}
assert(process.env.QA_CSS_FILE, "QA_CSS_FILE must point to real generated product CSS");
const builtCss = await readFile(process.env.QA_CSS_FILE, "utf8");
report.builtCssHash = hash(builtCss);
const css = `${builtCss}\n${neutral}`;
const { chromium, expect } = requireDeps("@playwright/test");
const browser = await chromium.launch({ headless: true });
const pixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a/pkAAAAASUVORK5CYII=",
  "base64"
);
const styles = (locator) =>
  locator.evaluate((element) => {
    const s = getComputedStyle(element),
      r = element.getBoundingClientRect();
    return {
      color: s.color,
      background: s.backgroundColor,
      font: s.fontFamily,
      width: r.width,
      height: r.height,
    };
  });
async function settleAnimations(scope) {
  await scope.evaluate(async () => {
    await document.fonts.ready;
    for (let pass = 0; pass < 3; pass++) {
      await Promise.all(
        document
          .getAnimations()
          .filter(
            (animation) =>
              animation.playState === "running" &&
              animation.effect?.getTiming().iterations !== Infinity
          )
          .map((animation) => animation.finished.catch(() => {}))
      );
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }
  });
}
function builtInClose(dialog) {
  return dialog.locator('[data-slot="sheet-close"]:visible, [data-slot="dialog-close"]:visible');
}
async function target44(locator) {
  await expect(locator).toBeVisible();
  await settleAnimations(locator);
  const box = await locator.boundingBox();
  assert(box, "Visible target needs a bounding box");
  assert(box.width >= 44 && box.height >= 44, JSON.stringify(box));
  return box;
}
async function closeTarget(dialog) {
  const close = builtInClose(dialog);
  await expect(close).toHaveCount(1);
  const box = await target44(close);
  // Paywall also exposes a separate "Maybe later" button named Close.
  // Measure every visible Close control, but click only the built-in target.
  for (const control of await dialog.getByRole("button", { name: "Close", exact: true }).all()) {
    await target44(control);
  }
  return box;
}
async function balanceContrast(menu) {
  const evidence = await menu.locator(".neutral-account-balance").evaluate((block) => {
    const background = getComputedStyle(block);
    return {
      background: background.backgroundColor,
      image: background.backgroundImage,
      labels: Array.from(block.querySelectorAll("p, a")).map((element) => ({
        text: element.textContent,
        color: getComputedStyle(element).color,
        opacity: getComputedStyle(element).opacity,
      })),
    };
  });
  assert.equal(evidence.background, "rgb(27, 29, 33)");
  assert.equal(evidence.image, "none");
  // WCAG relative luminance from the actual computed opaque colors.
  const luminance = (color) => {
    const channels = color
      .match(/[\d.]+/g)
      .slice(0, 3)
      .map(Number)
      .map((value) => {
        const normalized = value / 255;
        return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
      });
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  };
  const background = luminance(evidence.background);
  for (const label of evidence.labels) {
    assert.equal(label.opacity, "1", JSON.stringify(label));
    assert.equal(label.color, "rgb(244, 242, 239)", JSON.stringify(label));
    label.contrast =
      (Math.max(luminance(label.color), background) + 0.05) /
      (Math.min(luminance(label.color), background) + 0.05);
    assert(label.contrast >= 4.5, JSON.stringify(label));
  }
  return evidence;
}
async function creationContrast(link) {
  const colors = await link.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      foreground: style.color,
      background: style.backgroundImage,
      opacity: style.opacity,
      icon: getComputedStyle(element.querySelector("svg")).color,
    };
  });
  const luminance = (color) => {
    const channels = color
      .match(/[\d.]+/g)
      .slice(0, 3)
      .map(Number)
      .map((value) => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  };
  const stops = colors.background.match(/rgba?\([^)]+\)/g);
  assert(stops?.length, `Expected visible CTA gradient: ${JSON.stringify(colors)}`);
  assert.equal(colors.opacity, "1");
  for (const foreground of [colors.foreground, colors.icon]) {
    for (const stop of stops) {
      const light = luminance(foreground),
        dark = luminance(stop);
      const contrast = (Math.max(light, dark) + 0.05) / (Math.min(light, dark) + 0.05);
      assert(contrast >= 4.5, `CTA text/icon contrast ${contrast}: ${JSON.stringify(colors)}`);
    }
  }
  return colors;
}
const cases = [
  [
    "feed-interactions",
    "feed",
    async (page, fixture, capture, width) => {
      const cards = page.getByTestId("post-card");
      await expect(cards).toHaveCount(2);
      const free = cards.first(),
        locked = cards.nth(1);
      await expect(free.getByRole("button", { name: "Unlike", exact: true })).toHaveAttribute(
        "aria-pressed",
        "true"
      );
      fixture.likeFails = true;
      await free.getByRole("button", { name: "Unlike", exact: true }).click();
      await expect(page.getByText("Failed to update like. Please try again.")).toBeVisible();
      await expect(free.getByRole("button", { name: "Unlike", exact: true })).toHaveText("7");
      await expect(free.getByRole("button", { name: "Unlike", exact: true })).toHaveAttribute(
        "aria-pressed",
        "true"
      );
      fixture.likeFails = false;
      await free.getByRole("button", { name: "Unlike", exact: true }).click();
      await expect(free.getByRole("button", { name: "Like", exact: true })).toHaveText("6");
      fixture.followFails = true;
      await free.getByRole("button", { name: "Follow creator for free" }).click();
      await expect(page.getByText("Fixture follow failure")).toBeVisible();
      await expect(free.getByRole("button", { name: "Follow creator for free" })).toBeEnabled();
      fixture.followFails = false;
      await free.getByRole("button", { name: "Follow creator for free" }).click();
      await expect(free.getByRole("button", { name: "Unfollow creator" })).toBeVisible();
      await page.getByRole("button", { name: "Following", exact: true }).click();
      await expect(cards).toHaveCount(1);
      const tag = page
        .getByRole("button", { name: "#photo", exact: true })
        .filter({ visible: true });
      await tag.click();
      await expect(page.getByText("No posts tagged #photo")).toBeVisible();
      await page.getByRole("button", { name: "Clear filter", exact: true }).click();
      await page.getByRole("button", { name: "For You", exact: true }).click();
      await free.getByRole("button", { name: "Share", exact: true }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByText("Share this post")).toBeVisible();
      await expect(dialog).toHaveClass(/gfs-neutral/);
      fixture.shareCloseBox = await closeTarget(dialog);
      await capture("share");
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await locked.getByTestId("post-unlock-trigger").click();
      await expect(dialog.getByText("In-app unlock — coming soon")).toBeVisible();
      await expect(dialog).toHaveClass(/gfs-neutral/);
      fixture.paywallCloseBox = await closeTarget(dialog);
      await capture("paywall");
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await free.getByRole("button", { name: "View comments" }).click();
      await expect
        .poll(() => page.evaluate(() => window.__homeNavigation.at(-1)))
        .toBe("/posts/free-post");
      if (width < 768) {
        await page.getByRole("button", { name: "Open menu" }).click();
        await expect(dialog).toHaveClass(/gfs-neutral/);
        fixture.sideMenuCloseBox = await closeTarget(dialog);
        const menuLinks = dialog.locator("nav a:visible");
        fixture.sideMenuLinkBoxes = [];
        for (const link of await menuLinks.all())
          fixture.sideMenuLinkBoxes.push(await target44(link));
        const creationLink = dialog.getByRole("link", { name: "Start Creating", exact: true });
        await target44(creationLink);
        fixture.creationContrast = await creationContrast(creationLink);
        await capture("side-menu");
        const walletTrigger = dialog.getByRole("button", { name: /Wallet balance:/ });
        await walletTrigger.click();
        const wallet = page.getByRole("dialog").filter({ hasText: "Wallet top-ups coming soon" });
        await expect(wallet).toHaveClass(/gfs-neutral/);
        assert.equal((await styles(wallet)).background, "rgb(16, 17, 20)");
        await capture("wallet-nested");
        await wallet.getByRole("button", { name: "Got it" }).click();
        // The exiting wallet remains Radix's top dismissable layer until unmount.
        // Wait for its real dismissal and focus return before escaping the Sheet.
        await expect(wallet).toHaveCount(0);
        await expect(walletTrigger).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        const menuTrigger = page.getByRole("button", { name: "Open menu" });
        await expect(menuTrigger).toBeFocused();
        await menuTrigger.click();
        await closeTarget(dialog);
        await builtInClose(dialog).click();
        await expect(dialog).toHaveCount(0);
      } else {
        await page.getByRole("button", { name: "Account menu for Fixture Fan" }).click();
        await expect(page.getByRole("menu")).toHaveClass(/gfs-neutral/);
        await expect(page.getByRole("menu")).toContainText("$12.34");
        const menu = page.getByRole("menu");
        fixture.balanceContrast = await balanceContrast(menu);
        const add = menu.getByRole("link", { name: "Add", exact: true });
        fixture.accountAddBox = await target44(add);
        for (const item of await menu.getByRole("menuitem").all()) await target44(item);
        await capture("account");
        await add.click();
        await expect
          .poll(() => page.evaluate(() => window.__homeNavigation.at(-1)))
          .toBe("/me/wallet");
        await page.keyboard.press("Escape");
      }
      // Keep existing Escape checks, and also exercise each real Close target.
      await free.getByRole("button", { name: "Share", exact: true }).click();
      await closeTarget(dialog);
      await builtInClose(dialog).click();
      await expect(dialog).toHaveCount(0);
      await locked.getByTestId("post-unlock-trigger").click();
      await closeTarget(dialog);
      await builtInClose(dialog).click();
      await expect(dialog).toHaveCount(0);
      assert.equal(await page.getByRole("button", { name: "Send tip" }).count(), 0);
      assert.equal(await page.getByText(/Peeks/).count(), 0);
    },
  ],
  [
    "empty",
    "empty",
    async (page) => {
      await expect(page.getByText("No posts yet", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Following", exact: true }).click();
      await expect(page.getByText("No followed creators yet")).toBeVisible();
      await page.getByRole("button", { name: "Discover Creators", exact: true }).click();
      await expect(page.getByRole("button", { name: "For You", exact: true })).toHaveAttribute(
        "aria-pressed",
        "true"
      );
    },
  ],
  [
    "error-retry",
    "error",
    async (page) => {
      await expect(page.getByRole("alert", { name: "Feed temporarily unavailable" })).toBeVisible();
      await page.getByRole("button", { name: "Try again" }).focus();
      await page.keyboard.press("Enter");
      await expect.poll(() => page.evaluate(() => window.__homeRefreshes)).toBe(1);
    },
  ],
];
async function headerTargets(page) {
  await settleAnimations(page);
  const targets = await page
    .locator('.neutral-header button:visible, .neutral-header [data-slot="button"]:visible')
    .evaluateAll((elements) =>
      elements.map((element) => ({
        label: element.getAttribute("aria-label") || element.textContent,
        width: element.getBoundingClientRect().width,
        height: element.getBoundingClientRect().height,
      }))
    );
  assert(targets.length > 0);
  for (const target of targets)
    assert(target.width >= 44 && target.height >= 44, JSON.stringify(target));
  return targets;
}
cases.push([
  "navigation-unread-search",
  "navigation",
  async (page, fixture, capture, width) => {
    fixture.headerTargets = await headerTargets(page);
    const badges = page.locator(".neutral-unread-badge:visible");
    assert((await badges.count()) > 0);
    for (const badge of await badges.all()) {
      assert.equal((await styles(badge)).background, "rgb(244, 242, 239)");
      assert.equal((await styles(badge)).color, "rgb(16, 17, 20)");
      await expect(badge).toHaveText("3");
    }
    if (width >= 768) {
      const searchButton = page.getByTestId("search-button");
      await expect(searchButton).toHaveAccessibleName("Search creators, tags...");
      const textLayout = await searchButton.locator("span").evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        // Ellipsis can produce multiple fragments on the same line. Count
        // distinct vertical positions rather than treating each fragment as a line.
        const rects = [...range.getClientRects()].map((rect) => ({
          top: rect.top,
          height: rect.height,
          left: rect.left,
          width: rect.width,
        }));
        return {
          rects,
          lines: new Set(rects.map((rect) => rect.top)).size,
          textHeight: range.getBoundingClientRect().height,
          lineHeight: parseFloat(getComputedStyle(element).lineHeight),
          height: element.getBoundingClientRect().height,
          width: element.getBoundingClientRect().width,
        };
      });
      fixture.searchTextLayout = textLayout;
      assert.equal(textLayout.lines, 1, JSON.stringify(textLayout));
      assert(
        textLayout.width > 0 &&
          textLayout.textHeight <= textLayout.height &&
          textLayout.textHeight <= textLayout.lineHeight,
        JSON.stringify(textLayout)
      );
      await searchButton.focus();
      await page.keyboard.press("Enter");
      await page.getByTestId("search-input").fill("fixture");
      await expect(page.getByText("No creators found", { exact: true })).toBeVisible();
      const dropdown = page.locator(".neutral-search-results");
      assert.equal((await styles(dropdown)).background, "rgb(16, 17, 20)");
      assert.equal(
        await dropdown.evaluate((element) => getComputedStyle(element).backdropFilter),
        "none"
      );
      await headerTargets(page);
      await capture("search-empty");
      await page.getByRole("button", { name: "Close search", exact: true }).click();
    }
    await capture("unread");
  },
]);
for (const kind of ["read", "mutation-success", "mutation-failure"]) {
  cases.push([
    `identity-late-${kind}`,
    `identity-${kind}`,
    async (page, fixture, capture) => {
      const cards = page.getByTestId("post-card");
      if (kind === "read") {
        await expect.poll(() => fixture.delayed.length).toBe(2);
      } else {
        await expect
          .poll(
            () =>
              fixture.requests.filter(
                (request) => request.path === "/api/follow" && request.method === "GET"
              ).length
          )
          .toBe(1);
        await cards.first().getByRole("button", { name: "Follow creator for free" }).click();
        await expect.poll(() => fixture.delayed.length).toBe(1);
        await expect(cards.first().getByTestId("home-follow-btn")).toBeDisabled();
      }
      // Also prove keyed owner remount discards card-local optimistic like state.
      await cards.first().getByRole("button", { name: "Unlike", exact: true }).click();
      await expect(cards.first().getByRole("button", { name: "Like", exact: true })).toHaveText(
        "6"
      );
      await page.evaluate(() => window.__homeSwitchUser("fixture-fan-b"));
      await expect(cards.first().getByRole("button", { name: "Unlike", exact: true })).toHaveText(
        "7"
      );
      await expect(cards.nth(1).getByRole("button", { name: "Unfollow creator" })).toBeEnabled();
      await expect(
        cards.first().getByRole("button", { name: "Follow creator for free" })
      ).toBeEnabled();
      await expect(page.getByText("Fresh B Creator", { exact: true })).toHaveCount(1);
      await page.getByRole("button", { name: "Following", exact: true }).click();
      await expect(cards).toHaveCount(1);
      await expect(cards.first()).toContainText("Fixture locked post");
      await Promise.all(fixture.delayed.splice(0).map((release) => release()));
      await expect.poll(() => fixture.delivered).toBe(kind === "read" ? 2 : 1);
      // Two rendering frames ensure any delivered response and React update has run.
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      );
      await expect(cards).toHaveCount(1);
      await expect(cards.first()).toContainText("Fixture locked post");
      await expect(page.getByText("Fresh B Creator", { exact: true })).toHaveCount(1);
      await expect(page.getByText("Stale A Creator", { exact: true })).toHaveCount(0);
      await expect(page.getByText("Following!", { exact: true })).toHaveCount(0);
      await expect(page.getByText("Stale A mutation failure", { exact: true })).toHaveCount(0);
      await capture("owner-b-after-late-a");
    },
  ]);
}
try {
  for (const width of [320, 375, 390, 430, 768, 1440])
    for (const [name, scenario, run] of cases) {
      const context = await browser.newContext({
        viewport: { width, height: 1000 },
        serviceWorkers: "block",
      });
      const page = await context.newPage();
      const fixture = {
        requests: [],
        unexpected: [],
        pageErrors: [],
        likeFails: false,
        followFails: false,
        delayed: [],
        delivered: 0,
      };
      if (scenario === "identity-read") {
        // Deliberately model a transport that still delivers after abort, so
        // active/unmount guards are verified independently of fetch cancellation.
        await page.addInitScript(() => {
          const originalFetch = window.fetch.bind(window);
          window.fetch = (input, init) => {
            const { signal: _signal, ...options } = init || {};
            return originalFetch(input, options);
          };
        });
      }
      page.on("pageerror", (error) => fixture.pageErrors.push(error.message));
      await context.route("**/*", async (route) => {
        const request = route.request(),
          url = new URL(request.url());
        if (url.origin !== "http://home-neutral.invalid") {
          fixture.unexpected.push(url.href);
          return route.abort();
        }
        if (url.pathname === "/__qa")
          return route.fulfill({
            contentType: "text/html",
            body: '<!doctype html><html lang="en" class="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/__qa.css"></head><body><div id="root"></div><script src="/__qa.js"></script></body></html>',
          });
        if (url.pathname === "/__qa.js")
          return route.fulfill({
            contentType: "text/javascript",
            body: bundle.outputFiles[0].text,
          });
        if (url.pathname === "/__qa.css")
          return route.fulfill({ contentType: "text/css", body: css });
        if (url.pathname.startsWith("/images/"))
          return route.fulfill({ contentType: "image/png", body: pixel });
        fixture.requests.push({ path: url.pathname, method: request.method() });
        if (url.pathname === "/api/follow") {
          if (request.method() === "GET") {
            const ordinal = fixture.requests.filter(
              (entry) => entry.path === "/api/follow" && entry.method === "GET"
            ).length;
            if (scenario === "identity-read" && ordinal === 1) {
              await new Promise((resolve) => fixture.delayed.push(resolve));
              await route.fulfill({ json: { followingIds: ["creator-free"] } });
              fixture.delivered++;
              return;
            }
            return route.fulfill({
              json: {
                followingIds:
                  scenario.startsWith("identity-") && ordinal > 1 ? ["creator-locked"] : [],
              },
            });
          }
          if (scenario.startsWith("identity-mutation")) {
            await new Promise((resolve) => fixture.delayed.push(resolve));
            const success = scenario === "identity-mutation-success";
            await route.fulfill({
              status: success ? 200 : 503,
              json: { success, following: true, error: "Stale A mutation failure" },
            });
            fixture.delivered++;
            return;
          }
          return route.fulfill({
            status: fixture.followFails ? 503 : 200,
            json: {
              success: !fixture.followFails,
              following: request.method() === "POST",
              error: "Fixture follow failure",
            },
          });
        }
        if (url.pathname === "/api/creators/suggested") {
          const ordinal = fixture.requests.filter(
            (entry) => entry.path === "/api/creators/suggested"
          ).length;
          if (scenario === "identity-read" && ordinal === 1) {
            await new Promise((resolve) => fixture.delayed.push(resolve));
            await route.fulfill({
              json: { creators: [{ id: "stale-a", display_name: "Stale A Creator" }] },
            });
            fixture.delivered++;
            return;
          }
          return route.fulfill({
            json: {
              creators:
                scenario.startsWith("identity-") && ordinal > 1
                  ? [{ id: "fresh-b", display_name: "Fresh B Creator" }]
                  : [],
            },
          });
        }
        if (url.pathname === "/api/search")
          return route.fulfill({ json: { success: true, creators: [] } });
        if (url.pathname === "/api/creator/creator-locked")
          return route.fulfill({ json: { creator: { external_links: [] } } });
        if (url.pathname.endsWith("/like"))
          return route.fulfill({
            status: fixture.likeFails ? 503 : 200,
            json: {
              success: !fixture.likeFails,
              likesCount: request.method() === "DELETE" ? 6 : 7,
            },
          });
        fixture.unexpected.push(url.pathname);
        return route.abort();
      });
      const capture = async (suffix) => {
        // Let actual UI settle: no CSS hiding, forced opacity or disabled animations.
        await page.mouse.move(0, 0);
        await expect(page.locator("[data-sonner-toast]:visible")).toHaveCount(0, {
          timeout: 15000,
        });
        await settleAnimations(page);
        for (const portal of await page
          .locator('[role="dialog"]:visible, [role="menu"]:visible')
          .all()) {
          await expect(portal).toHaveCSS("opacity", "1");
        }
        return page.screenshot({
          path: path.join(evidence, `${width}-${name}-${suffix}.png`),
          fullPage: true,
        });
      };
      let result;
      try {
        await page.goto(`http://home-neutral.invalid/__qa?scenario=${scenario}`);
        if (scenario === "navigation")
          await expect(
            page.getByText("Navigation fixture with unread notifications")
          ).toBeVisible();
        else await expect(page.getByTestId("home-feed")).toBeVisible();
        await headerTargets(page);
        const shell = page.locator(".gfs-neutral").first();
        const computed = await styles(shell);
        assert.equal(computed.background, "rgb(0, 0, 0)");
        assert(!/Fraunces|Fira/.test(computed.font), computed.font);
        if (scenario === "feed") {
          const primary = await styles(page.getByTestId("post-unlock-trigger"));
          assert.equal(primary.background, "rgb(244, 242, 239)");
          assert.equal(primary.color, "rgb(16, 17, 20)");
          const targets = await page.locator(".home-layout button:visible").evaluateAll((buttons) =>
            buttons.map((button) => ({
              text: button.textContent,
              w: button.getBoundingClientRect().width,
              h: button.getBoundingClientRect().height,
            }))
          );
          for (const target of targets)
            assert(target.w >= 44 && target.h >= 44, JSON.stringify(target));
        }
        await capture("initial");
        await run(page, fixture, capture, width);
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
          false,
          "No horizontal overflow"
        );
        assert.deepEqual(fixture.unexpected, []);
        assert.deepEqual(fixture.pageErrors, []);
        result = {
          width,
          name,
          status: "PASS",
          computed,
          requests: fixture.requests,
          targets: {
            shareClose: fixture.shareCloseBox,
            paywallClose: fixture.paywallCloseBox,
            sideMenuClose: fixture.sideMenuCloseBox,
            sideMenuLinks: fixture.sideMenuLinkBoxes,
            accountAdd: fixture.accountAddBox,
          },
          balanceContrast: fixture.balanceContrast,
          creationContrast: fixture.creationContrast,
          searchTextLayout: fixture.searchTextLayout,
        };
      } catch (error) {
        result = { width, name, status: "FAIL", error: error.stack, fixture };
      }
      await capture(result.status.toLowerCase());
      await writeFile(path.join(evidence, `${width}-${name}.html`), await page.content());
      report.cases.push(result);
      await save();
      for (const release of fixture.delayed.splice(0)) release();
      await context.close();
    }
  report.status = report.cases.every((test) => test.status === "PASS") ? "PASS" : "FAIL";
} finally {
  await browser.close();
  await save();
}
console.log(
  JSON.stringify({
    status: report.status,
    cases: report.cases.length,
    evidence,
    scope: report.scope,
  })
);
if (report.status !== "PASS") process.exitCode = 1;
