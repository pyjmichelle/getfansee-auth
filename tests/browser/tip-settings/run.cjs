const req = require("module").createRequire(process.cwd() + "/package.json"),
  { build } = req("./node_modules/.pnpm/node_modules/esbuild"),
  { expect, chromium } = req("@playwright/test"),
  fs = require("fs");
const dir = process.env.QA_EVIDENCE_DIR;
if (!dir) throw Error("Set QA_EVIDENCE_DIR to a new evidence directory");
fs.mkdirSync(dir, { recursive: true });
(async () => {
  console.log(
    "Synthetic HTTP and auth, simplified PageShell",
    require("node:child_process").execSync("git rev-parse HEAD").toString().trim()
  );
  const from = "app/globals.css";
  const css = (
    await req("postcss")([req("@tailwindcss/postcss")()]).process(fs.readFileSync(from, "utf8"), {
      from,
    })
  ).css;

  const bundle = await build({
    stdin: {
      contents:
        'import {createRoot} from "react-dom/client"; import "./styles/neutral-v6.css"; import Page from "./app/creator/studio/tips/page"; import {TipModal} from "./components/tip-modal"; import {DEFAULT_TIP_SETTINGS} from "./lib/tips"; window.defaults=DEFAULT_TIP_SETTINGS; const root=createRoot(document.body);import {SupportBlock} from "./components/support-block"; window.block=k=>root.render(<SupportBlock creatorId="creator" refreshKey={k} onTip={()=>{}}/>);window.fan=()=>root.render(<TipModal theme="neutral" open onOpenChange={()=>{}} creatorId="creator"/>);root.render(<Page/>);',
      resolveDir: process.cwd(),
      loader: "tsx",
    },
    bundle: true,
    write: false,
    outfile: "tips.js",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"development"' },
    plugins: [
      {
        name: "boundaries",
        setup(b) {
          b.onResolve(
            {
              filter:
                /^(next\/(link|navigation)|@\/contexts\/auth-context|@\/components\/page-shell|sonner)$/,
            },
            (args) => ({ path: args.path, namespace: "fixture" })
          );
          b.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
            loader: "tsx",
            resolveDir: process.cwd(),
            contents: `
const auth={authenticated:true,user:{id:"creator"},profile:{role:'creator'}}, router={push(){throw Error('redirect')}};
export const useRouter=()=>router,useAuth=()=>auth,usePathname=()=>"/creator/studio/tips",PageShell=({children,className})=><div className={"gfs-v6 gfs-neutral "+className}><main className="px-4">{children}</main></div>;
export default function Link(props){return <a {...props}/>};
export const toast={success:v=>window.notice=v,error:v=>window.notice=v};`,
          }));
        },
      },
    ],
  });
  const browser = await chromium.launch();
  try {
    let attempts = 0,
      reads = 0,
      fanReads = 0;
    let version = "new",
      release;
    const pending = new Promise((resolve) => {
      release = resolve;
    });
    let finishTip;
    const pendingTip = new Promise((resolve) => {
      finishTip = resolve;
    });
    const problems = [];
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    page.on("pageerror", (e) => problems.push(e.message));
    await page.route("**/*", async (route) => {
      const r = route.request(),
        url = new URL(r.url());
      if (url.pathname === "/creator/studio/tips")
        return route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" });
      if (url.pathname === "/api/tip") {
        expect(r.postDataJSON().amountCents).toBe(100);
        await pendingTip;
        return route.fulfill({ status: 503, json: { success: false, error: "Synthetic failure" } });
      }
      if (url.pathname === "/api/creator/creator/tip-settings") {
        fanReads++;
        if (fanReads >= 3 && fanReads !== 4)
          return route.fulfill({
            json: {
              success: true,
              settings: await page.evaluate(() => window.defaults),
              supporters: [
                {
                  display_name: "Sample Fan",
                  amount_cents: 100,
                  created_at: new Date().toISOString(),
                },
              ],
            },
          });
        if (fanReads === 1 || fanReads === 4)
          return route.fulfill({ status: 503, json: { success: false } });
        return route.fulfill({ json: { success: true, settings: { enabled: false } } });
      }
      if (url.pathname === "/api/creator/tip-settings") {
        expect(r.headers()["x-expected-user-id"]).toBe("creator");
        if (r.method() === "GET") {
          if (++reads === 1) return route.fulfill({ status: 503, json: { success: false } });
          return route.fulfill({
            json: { success: true, version, settings: await page.evaluate(() => window.defaults) },
          });
        }
        expect(r.method()).toBe("PUT");
        expect(r.postDataJSON().preset_amounts_cents.every(Number.isInteger)).toBeTruthy();
        expect(r.headers()["x-settings-version"]).toBe(version);
        if (attempts === 0) await pending;
        if (attempts === 12) return route.fulfill({ status: 409, json: { success: false } });
        if (attempts % 2 === 1) version = new Date().toISOString();
        return ++attempts % 2
          ? route.fulfill({ status: 500, json: { success: false, error: "Retry fixture" } })
          : route.fulfill({ json: { success: true, version, settings: r.postDataJSON() } });
      }
      return route.abort();
    });
    await page.goto("http://tips.fixture/creator/studio/tips");
    await page.addStyleTag({
      content: css + bundle.outputFiles.find((x) => x.path.endsWith(".css")).text,
    });
    await page.addScriptTag({
      content: bundle.outputFiles.find((x) => x.path.endsWith(".js")).text,
    });
    const c = page.getByRole("checkbox"),
      label = page.locator(".gfs-check-label"),
      btn = page.getByRole("button", { name: "Save settings" });
    await expect(page.getByRole("alert")).toContainText("Unable to load");
    await expect(btn).toHaveCount(0);
    await page.getByRole("button", { name: "Try again" }).click();
    for (const width of [320, 375, 390, 430, 768, 1440]) {
      await page.setViewportSize({ width, height: 850 });
      await expect(btn).toBeDisabled();
      await expect(c).not.toBeChecked();
      const sw = page.getByRole("switch", { name: "Enable support goal" });
      await expect(sw).toHaveCSS("height", "44px");
      expect(await sw.evaluate((el) => getComputedStyle(el, "::before").width)).toBe("40px");
      await sw.focus();
      await page.keyboard.press("Space");
      await expect(page.locator("#goal-title")).toBeVisible();
      await page.locator('label[for="tips-goal"]').click();
      await expect(sw).not.toBeChecked();
      await expect(page.getByLabel("Unit label")).toHaveCSS("font-size", "16px");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true
      );
      await expect(c.locator('[data-slot="checkbox-mark"]')).toHaveCSS("width", "20px");
      await expect(c).toHaveCSS("width", "44px");
      await expect(label).toHaveCSS("font-size", "14px");
      const counter = page.locator(".tips-count");
      await page.getByLabel("Thank-you message").fill("x".repeat(280));
      expect(
        await counter.evaluate((el) => {
          const r = document.createRange();
          r.selectNodeContents(el);
          return r.getClientRects().length;
        })
      ).toBe(1);
      await page.getByLabel("Thank-you message").fill("");
      const dollar = page.locator(".tips-dollar").first();
      await dollar.scrollIntoViewIfNeeded();
      expect(
        await dollar.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const input = el.nextElementSibling;
          return (
            getComputedStyle(el).zIndex !== "auto" &&
            r.right <=
              input.getBoundingClientRect().left +
                parseFloat(getComputedStyle(input).paddingLeft) &&
            document.elementFromPoint(r.x + 3, r.y + 5) === input
          );
        })
      ).toBe(true);
      await c.focus();
      await page.keyboard.press("Space");
      await expect(btn).toBeEnabled();
      await label.click({ position: { x: 3, y: 16 } });
      await expect(btn).toBeDisabled();
      for (const href of ["/acceptable-use", "/terms"]) {
        const link = label.locator('a[href="' + href + '"]');
        const [popup] = await Promise.all([page.waitForEvent("popup"), link.click()]);
        await popup.close();
        await expect(c).not.toBeChecked();
      }
      await c.click({ position: { x: 3, y: 3 } });
      await expect(btn).toBeEnabled();
      await page.screenshot({ fullPage: true, path: dir + "/tips-" + width + ".png" });
      await btn.click();
      if (width === 320) {
        await expect(page.getByRole("switch", { name: "Show recent supporters" })).toBeDisabled();
        await expect(page.getByLabel("Unit label")).toBeDisabled();
        release();
      }
      await page.waitForFunction(() => window.notice === "Retry fixture");
      await expect(btn).toBeEnabled();
      await btn.click();
      await page.waitForFunction(() => window.notice === "Tip settings saved.");
      await c.click();
      await expect(btn).toBeDisabled();
      console.log(width, "PASS", attempts);
    }
    expect(attempts).toBe(12);
    await c.click();
    await btn.click();
    await expect(page.getByRole("alert")).toContainText("changed elsewhere");
    await expect(btn).toBeDisabled();
    await page.getByRole("button", { name: "Reload saved settings" }).click();
    await expect(c).not.toBeChecked();
    await expect(btn).toBeDisabled();
    await page.evaluate(() => window.fan());
    await expect(page.getByRole("alert")).toContainText("Unable to load");
    await expect(page.getByLabel("Optional message for the creator")).toHaveCount(0);
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("This creator is not accepting tips.")).toBeVisible();
    await expect(page.getByLabel("Optional message for the creator")).toHaveCount(0);
    await page.evaluate(() => window.block(0));
    await expect(page.getByText("Sample Fan")).toBeVisible();
    await page.evaluate(() => window.block(1));
    await expect(page.getByText("Sample Fan")).toHaveCount(0);
    await expect.poll(() => fanReads).toBe(4);
    await page.evaluate(() => window.block(2));
    await expect(page.getByText("Sample Fan")).toBeVisible();
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 840 });
      await page.evaluate(() => window.fan());
      await expect(page.getByLabel("Optional message for the creator")).toBeVisible();
      if (width === 390) {
        const preset = page.getByRole("button", { name: "$1", exact: true });
        await preset.click();
        await page.getByRole("button", { name: /^Tip \$1/ }).click();
        await expect(preset).toBeDisabled();
        await expect(page.getByLabel("Custom tip amount in dollars")).toBeDisabled();
        await expect(page.getByLabel("Optional message for the creator")).toBeDisabled();
        finishTip();
        await expect(preset).toBeEnabled();
      }
      await page.evaluate(() => window.block(3));
      await expect(page.getByText("Sample Fan")).toBeVisible();
    }
    expect(problems).toEqual([]);
    console.log("Fan unavailable, retry and disabled PASS");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
