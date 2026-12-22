/**
 * Synthetic Auth UI regression. Intercepts the existing Supabase HTTP boundary;
 * example.invalid mailboxes never receive mail. This does not accept live Auth,
 * mail delivery, hosted policies, OAuth or production configuration.
 * Run against root's integrated fixture server; no cookies bypass age/geo policy.
 */
import { test, expect, type Locator, type Route } from "@playwright/test";

const fixtureAuthUrl = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || "http://127.0.0.1:54321");
const fixturePageUrl = new URL(process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:3000");
for (const url of [fixtureAuthUrl, fixturePageUrl]) {
  if (
    url.protocol !== "http:" ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  ) {
    throw new Error("Synthetic Auth regression requires a credential-free loopback fixture URL.");
  }
}

function syntheticAuthCorsHeaders(route: Route) {
  const requestHeaders = route.request().headers();
  if (route.request().method() === "OPTIONS" || requestHeaders.origin) {
    expect(requestHeaders.origin).toBe(fixturePageUrl.origin);
  }
  return {
    "access-control-allow-origin": fixturePageUrl.origin,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers":
      requestHeaders["access-control-request-headers"] ||
      "apikey, authorization, content-type, x-client-info, x-supabase-api-version",
    vary: "Origin",
  };
}

async function expectTouchTarget(target: Locator) {
  await expect(target).toBeVisible();
  const box = await target.boundingBox();
  expect(box, "visible control must have a rendered hit area").not.toBeNull();
  expect(box!.width, "hit area width").toBeGreaterThanOrEqual(44);
  expect(box!.height, "hit area height").toBeGreaterThanOrEqual(44);
}

for (const width of [320, 390, 768, 1440]) {
  test(`synthetic auth layout and keyboard at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/auth?mode=login");
    const email = page.getByTestId("auth-email");
    await expect(email).toBeVisible();
    await expect(page.locator(".auth-v6")).toHaveCSS("background-color", "rgb(0, 0, 0)");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true
    );
    for (const target of [
      page.getByTestId("auth-tab-login"),
      page.getByTestId("auth-tab-signup"),
      page.getByRole("button", { name: "Show password", exact: true }),
      page.getByTestId("auth-submit"),
    ]) {
      await expectTouchTarget(target);
    }
    await email.focus();
    await expect(email).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("auth-password")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Show password", exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("auth-password")).toHaveAttribute("type", "text");
    await expect(page.getByRole("button", { name: "Hide password" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await page.getByTestId("auth-tab-signup").click();
    await expect(page.getByTestId("auth-submit")).toBeDisabled();
    const ageCheckbox = page.getByTestId("auth-age-checkbox");
    const ageLabel = page.locator('label[for="age-confirm"]');
    for (const target of [
      page.getByTestId("auth-tab-login"),
      page.getByTestId("auth-tab-signup"),
      page.getByRole("button", { name: "Show password", exact: true }),
      page.getByTestId("auth-submit"),
      ageCheckbox,
      ageLabel,
    ]) {
      await expectTouchTarget(target);
    }
    await expect(ageLabel).toContainText("I confirm I am 18 years or older");
    await expect(ageCheckbox).toHaveAttribute("id", "age-confirm");
    // Click the label text away from its Terms/Privacy links to verify its hit area.
    const mark = ageCheckbox.locator('[data-slot="checkbox-mark"]');
    await expect(mark).toHaveCSS("width", "20px");
    await expect(mark).toHaveCSS("height", "20px");
    await expect(ageLabel).toHaveCSS("font-size", "14px");
    await ageCheckbox.focus();
    await page.keyboard.press("Space");
    await expect(ageCheckbox).toBeChecked();
    await page.keyboard.press("Space");
    await expect(ageCheckbox).not.toBeChecked();
    await ageLabel.click({ position: { x: 5, y: 10 } });
    await expect(ageCheckbox).toBeChecked();
    await ageLabel.click({ position: { x: 5, y: 10 } });
    await expect(ageCheckbox).not.toBeChecked();
    await page.getByTestId("auth-age-checkbox").click();
    await expect(page.getByTestId("auth-submit")).toBeEnabled();
    await page.screenshot({
      path: `test-results/auth-v6-signup-${width}-synthetic.png`,
      fullPage: true,
    });
    for (const path of ["/auth/forgot-password", "/auth/resend-verification", "/auth/verify"]) {
      await page.goto(path);
      await expect(page.locator(".auth-v6-card")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true
      );
      await page.screenshot({
        path: `test-results/auth-v6-${path.split("/").pop()}-${width}-synthetic.png`,
        fullPage: true,
      });
    }
  });
}

test("synthetic login and signup errors use existing Auth HTTP calls and recover", async ({
  page,
}) => {
  const requests: { path: string; body: Record<string, unknown> }[] = [];
  await page.route(
    (url) =>
      url.origin === fixtureAuthUrl.origin && /^\/auth\/v1\/(token|signup)$/.test(url.pathname),
    async (route) => {
      const headers = syntheticAuthCorsHeaders(route);
      if (route.request().method() === "OPTIONS") {
        return route.fulfill({ status: 204, headers, body: "" });
      }
      expect(route.request().method()).toBe("POST");
      requests.push({
        path: new URL(route.request().url()).pathname,
        body: route.request().postDataJSON(),
      });
      await route.fulfill({
        status: 400,
        headers,
        contentType: "application/json",
        body: JSON.stringify({
          error: "invalid_grant",
          error_description: "Synthetic request rejected. Try again.",
        }),
      });
    }
  );
  await page.goto("/auth?mode=login");
  await page.getByTestId("auth-email").fill("synthetic@example.invalid");
  await page.getByTestId("auth-password").fill("short");
  await page.getByTestId("auth-submit").click();
  await expect(page.locator(".auth-v6-card").getByRole("alert")).toContainText("at least 8");
  expect(requests).toHaveLength(0);
  await page.getByTestId("auth-password").fill("SyntheticPassword123!");
  for (let retry = 0; retry < 2; retry++) {
    await page.getByTestId("auth-submit").click();
    await expect(page.locator(".auth-v6-card").getByRole("alert")).toContainText(
      "Synthetic request rejected"
    );
    await expect(page.getByTestId("auth-submit")).toBeEnabled();
  }
  expect(requests.filter((request) => request.path.endsWith("/token"))).toHaveLength(2);
  expect(requests[0].body.email).toBe("synthetic@example.invalid");
  await page.getByTestId("auth-tab-signup").click();
  await page.getByTestId("auth-email").fill("synthetic@example.invalid");
  await page.getByTestId("auth-password").fill("SyntheticPassword123!");
  await page.getByTestId("auth-age-checkbox").click();
  await page.getByTestId("auth-submit").click();
  await expect(page.locator(".auth-v6-card").getByRole("alert")).toContainText(
    "Synthetic request rejected"
  );
  expect(requests.some((request) => request.path.endsWith("/signup"))).toBe(true);
});

test("synthetic recovery request can fail, retry and show a request acknowledgement", async ({
  page,
}) => {
  let calls = 0;
  await page.route(
    (url) => url.origin === fixtureAuthUrl.origin && url.pathname === "/auth/v1/recover",
    async (route) => {
      const headers = syntheticAuthCorsHeaders(route);
      if (route.request().method() === "OPTIONS") {
        return route.fulfill({ status: 204, headers, body: "" });
      }
      expect(route.request().method()).toBe("POST");
      calls++;
      expect(route.request().postDataJSON().email).toBe("synthetic@example.invalid");
      await route.fulfill({
        status: calls === 1 ? 400 : 200,
        headers,
        contentType: "application/json",
        body: calls === 1 ? JSON.stringify({ msg: "Synthetic recovery failure" }) : "{}",
      });
    }
  );
  await page.goto("/auth/forgot-password");
  await page.getByLabel("Email", { exact: true }).fill("synthetic@example.invalid");
  await page.getByRole("button", { name: "Send Reset Link" }).click();
  await expect(page.locator(".auth-v6-card").getByRole("alert")).toContainText(
    "Synthetic recovery failure"
  );
  await page.getByRole("button", { name: "Send Reset Link" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  await expect(page.getByText("If an account exists", { exact: false })).toBeVisible();
  expect(calls).toBe(2); // HTTP fixture acknowledgement is not actual email delivery.
});

for (const suffix of ["", "#error=access_denied&error_code=otp_expired"]) {
  test(`synthetic reset rejects missing/invalid session ${suffix || "missing"}`, async ({
    page,
  }) => {
    let updates = 0;
    await page.route("**/auth/v1/user**", async (route) => {
      if (route.request().method() === "PUT") updates++;
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: '{"msg":"Invalid token"}',
      });
    });
    await page.goto(`/auth/reset-password${suffix}`);
    await expect(page.getByRole("heading", { name: "Request a new reset link" })).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByRole("link", { name: "Send a new reset link" })).toHaveAttribute(
      "href",
      "/auth/forgot-password"
    );
    await expect(page.getByLabel("New Password", { exact: true })).toHaveCount(0);
    expect(updates).toBe(0);
  });
}

test("synthetic invalid verification token exposes resend recovery", async ({ page }) => {
  await page.route("**/auth/v1/verify**", (route) =>
    route.fulfill({
      status: 403,
      contentType: "application/json",
      body: '{"msg":"Token has expired or is invalid"}',
    })
  );
  await page.goto("/auth/verify?token=synthetic-invalid-token&type=signup");
  await expect(page.getByRole("heading", { name: "Verification Failed" })).toBeVisible();
  await page.getByRole("button", { name: "Resend confirmation email" }).click();
  await expect(page).toHaveURL(/\/auth\/resend-verification/);
});
