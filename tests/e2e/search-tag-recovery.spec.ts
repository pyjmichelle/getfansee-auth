import { test, expect, type Page } from "@playwright/test";

// Explicit UI response fixtures. These checks do not certify live Auth, RLS or persistence.
const creatorId = "11111111-1111-4111-8111-111111111111";
const creator = {
  id: creatorId,
  display_name: "Real API Creator",
  username: "real_creator",
  bio: "A real response fixture",
  avatar_url: null,
};

async function profileFixtures(page: Page, getCreator: () => { status: number; body: unknown }) {
  await page.route(`**/api/creator/${creatorId}`, (route) => {
    const response = getCreator();
    return route.fulfill({ status: response.status, json: response.body });
  });
  await page.route(`**/api/creator/${creatorId}/posts`, (route) =>
    route.fulfill({ json: { posts: [], unlockedStates: {} } })
  );
  await page.route("**/api/follow?**", (route) =>
    route.fulfill({ json: { success: true, following: false, count: 0 } })
  );
  await page.route("**/api/creators/*/view", (route) => route.fulfill({ json: { success: true } }));
}

test.describe("real search and creator consumer recovery", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("search failure is recoverable and never becomes showcase people or fabricated metrics", async ({
    page,
  }) => {
    let failed = true;
    const queries: string[] = [];
    await page.route("**/api/search?**", (route) => {
      queries.push(new URL(route.request().url()).searchParams.get("q") || "");
      return route.fulfill({
        status: failed ? 503 : 200,
        json: failed ? { success: false } : { success: true, creators: [creator], posts: [] },
      });
    });
    await page.goto("/search?q=sophia");
    const area = page.getByTestId("search-page");
    await expect(area.getByRole("alert")).toContainText("Search is unavailable");
    await expect(area.getByTestId("search-empty")).toHaveCount(0);
    await expect(area).not.toContainText("Sophia Creative");
    failed = false;
    await area.getByRole("button", { name: "Retry search", exact: true }).click();
    await expect(area.getByTestId("search-results")).toContainText(creator.display_name);
    await expect(area.getByRole("alert")).toHaveCount(0);
    await expect(area.getByTestId("search-results")).not.toContainText(/\$|5,000|120 posts|subs/);
    expect(queries).toEqual(["sophia", "sophia"]);
  });

  test("only a successful empty search shows its empty state", async ({ page }) => {
    await page.route("**/api/search?**", (route) =>
      route.fulfill({ json: { success: true, creators: [], posts: [] } })
    );
    await page.goto("/search?q=sophia");
    await expect(page.getByTestId("search-empty")).toContainText("No creators found");
    await expect(page.getByTestId("search-results")).toHaveCount(0);
    await expect(page.getByTestId("search-page")).not.toContainText("Sophia Creative");
  });

  test("an obsolete search cannot replace a newer result", async ({ page }) => {
    let releaseOld!: () => void;
    let observedOld!: () => void;
    let finishedOld!: () => void;
    const seen = new Promise<void>((resolve) => {
      observedOld = resolve;
    });
    const done = new Promise<void>((resolve) => {
      finishedOld = resolve;
    });
    await page.route("**/api/search?**", async (route) => {
      const old = new URL(route.request().url()).searchParams.get("q") === "older";
      if (old) {
        observedOld();
        await new Promise<void>((resolve) => {
          releaseOld = resolve;
        });
      }
      await route
        .fulfill({
          json: {
            success: true,
            creators: [{ ...creator, display_name: old ? "Obsolete Creator" : "Latest Creator" }],
            posts: [],
          },
        })
        .catch(() => {});
      if (old) finishedOld();
    });
    await page.goto("/search");
    const input = page.getByTestId("search-page").getByTestId("search-input");
    await input.fill("older");
    await seen;
    await input.fill("newer");
    await expect(page.getByTestId("search-results")).toContainText("Latest Creator");
    releaseOld();
    await done;
    await expect(page.getByTestId("search-results")).toContainText("Latest Creator");
    await expect(page.getByTestId("search-results")).not.toContainText("Obsolete Creator");
  });

  test("desktop search clears stale results on failure and retries the same query", async ({
    page,
  }) => {
    let retry = false;
    const queries: string[] = [];
    await page.route("**/api/search?**", (route) => {
      const query = new URL(route.request().url()).searchParams.get("q") || "";
      queries.push(query);
      const failed = query === "broken" && !retry;
      return route.fulfill({
        status: failed ? 503 : 200,
        json: failed
          ? { success: false }
          : { success: true, creators: query === "broken" ? [] : [creator], posts: [] },
      });
    });
    await page.goto("/search");
    await page.getByTestId("search-button").first().click();
    const nav = page.getByTestId("search-modal");
    const input = nav.getByRole("textbox", { name: "Search creators", exact: true });
    await input.fill("first");
    await expect(nav).toContainText(creator.display_name);
    await input.fill("broken");
    await expect(nav.getByRole("alert")).toContainText("Search is unavailable");
    await expect(nav).not.toContainText(creator.display_name);
    await expect(nav).not.toContainText("No creators found");
    retry = true;
    await nav.getByRole("button", { name: "Retry search", exact: true }).click();
    await expect(nav).toContainText("No creators found");
    expect(queries.slice(-2)).toEqual(["broken", "broken"]);
    await input.press("Escape");
    await expect(page.getByTestId("search-modal")).toHaveCount(0);
  });

  test("tag service failure is not an empty list and retry recovers", async ({ page }) => {
    let failed = true;
    await page.route("**/api/tags/recovery/posts", (route) =>
      route.fulfill({
        status: failed ? 503 : 200,
        json: failed
          ? { success: false }
          : { success: true, posts: [], tag: { name: "recovery", category: "art" } },
      })
    );
    await page.goto("/tags/recovery");
    await expect(page.getByRole("alert", { name: "Tag loading error" })).toContainText(
      "Could not load this tag"
    );
    await expect(page.getByText("No posts found", { exact: true })).toHaveCount(0);
    failed = false;
    await page.getByRole("button", { name: "Retry tag" }).click();
    await expect(page.getByRole("heading", { name: "No posts found", exact: true })).toBeVisible();
    await expect(page.getByRole("alert", { name: "Tag loading error" })).toHaveCount(0);
  });

  test("a missing known demo creator remains a real not-found response", async ({ page }) => {
    let requests = 0;
    await page.route("**/api/creator/mock-creator-1", (route) => {
      requests++;
      return route.fulfill({ status: 404, json: { error: "Creator not found" } });
    });
    await page.route("**/api/creator/mock-creator-1/posts", (route) =>
      route.fulfill({ json: { posts: [], unlockedStates: {} } })
    );
    await page.route("**/api/follow?**", (route) =>
      route.fulfill({ json: { success: true, count: 0, following: false } })
    );
    await page.goto("/creator/mock-creator-1");
    await expect(page.getByRole("alert", { name: "Creator Not Found" })).toContainText(
      "Creator Not Found"
    );
    await expect(page.getByText("Sophia Creative", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Try Again", exact: true }).click();
    await expect.poll(() => requests).toBe(2);
    await expect(page.getByRole("alert", { name: "Creator Not Found" })).toContainText(
      "Creator Not Found"
    );
  });

  test("creator retry uses the API and unknown counts and price remain unknown", async ({
    page,
  }) => {
    let failed = true;
    await profileFixtures(page, () =>
      failed ? { status: 503, body: { error: "Unavailable" } } : { status: 200, body: { creator } }
    );
    await page.goto(`/creator/${creatorId}`);
    await expect(page.getByRole("alert", { name: "Unable to load creator" })).toContainText(
      "Unable to load creator"
    );
    failed = false;
    await page.getByRole("button", { name: "Try Again", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: creator.display_name, exact: true })
    ).toBeVisible();
    await expect(page.getByTestId("creator-handle")).toHaveText("@real_creator");
    await expect(page.getByTestId("subscribers-count")).toContainText("—");
    await expect(page.getByTestId("followers-count")).toContainText("0");
    await expect(page.getByTestId("subscribe-button").first()).toBeDisabled();
    await expect(page.locator("body")).not.toContainText("$9.99");
  });

  test("an explicitly provided zero subscriber count is preserved", async ({ page }) => {
    await profileFixtures(page, () => ({
      status: 200,
      body: {
        creator: { ...creator, username: null, subscriber_count: 0, subscription_price_cents: 0 },
      },
    }));
    await page.goto(`/creator/${creatorId}`);
    await expect(page.getByTestId("subscribers-count")).toContainText("0");
    await expect(page.getByTestId("subscribers-count")).not.toContainText("—");
    await expect(page.getByTestId("creator-handle")).toHaveCount(0);
  });
});
