import { test, expect, type Page } from "@playwright/test";

// UI regression fixtures only: these requests do not assert live database behavior.
const tags = [
  { name: "Portraits", slug: "portraits" },
  { name: "Music", slug: "music" },
];
const creators = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    display_name: "Ada Studio",
    avatar_url: null,
    bio: "Portraits and illustration",
    category: "Art",
    tags: [tags[0]],
    is_verified: true,
    is_founding_creator: false,
    follower_count: 12,
    post_count: 4,
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    display_name: "Bea Music",
    avatar_url: null,
    bio: "Live acoustic music",
    category: "Music",
    tags: [tags[1]],
    is_verified: false,
    is_founding_creator: false,
    follower_count: 8,
    post_count: 2,
  },
];

async function dismissPreferences(page: Page) {
  await page.addInitScript(() => localStorage.setItem("gfs_pref_quiz_dismissed", "1"));
}

test.describe("Discover neutral v6", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("searches current results and clears without inventing commercial data", async ({
    page,
  }) => {
    await dismissPreferences(page);
    await page.route("**/api/creators/directory?**", (route) =>
      route.fulfill({ json: { success: true, creators, availableTags: tags } })
    );
    await page.goto("/creators");
    await expect(page.getByTestId("creator-directory-card")).toHaveCount(2);
    const search = page.getByRole("searchbox", { name: "Search current creator results" });
    await search.fill("illustration");
    await expect(page.getByTestId("creator-directory-card")).toHaveCount(1);
    await expect(page.getByRole("heading", { name: "Ada Studio" })).toBeVisible();
    await search.fill("no matching creator");
    await expect(page.getByRole("heading", { name: "No search matches" })).toBeVisible();
    await page.getByRole("button", { name: "Clear search", exact: true }).last().click();
    await expect(search).toHaveValue("");
    await expect(page.getByTestId("creator-directory-card")).toHaveCount(2);
    await expect(page.getByTestId("creators-grid")).not.toContainText(/Peeks|VIP|\$|4\.9/);
    await expect(page.getByRole("link", { name: /Ada Studio/ })).toHaveAttribute(
      "href",
      `/creator/${creators[0].id}`
    );
  });

  test("keeps category, interest and sorting filters connected to the API", async ({ page }) => {
    await dismissPreferences(page);
    const requests: URL[] = [];
    await page.route("**/api/creators/directory?**", (route) => {
      const url = new URL(route.request().url());
      requests.push(url);
      return route.fulfill({
        json: {
          success: true,
          creators: url.searchParams.get("category") === "Art" ? [creators[0]] : creators,
          availableTags: tags,
        },
      });
    });
    await page.goto("/creators");
    await expect(page.getByTestId("creator-directory-card")).toHaveCount(2);
    const categories = page.getByRole("group", { name: "Creator categories" });
    await categories.getByRole("button", { name: "Art", exact: true }).click();
    await expect(page.getByTestId("creator-directory-card")).toHaveCount(1);
    await expect(categories.getByRole("button", { name: "Art", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await page
      .getByRole("group", { name: "Creator interests" })
      .getByRole("button", { name: "#Portraits" })
      .click();
    await expect.poll(() => requests.at(-1)?.searchParams.get("tags")).toBe("portraits");
    await page
      .getByRole("group", { name: "Sort creators" })
      .getByRole("button", { name: "New", exact: true })
      .click();
    await expect.poll(() => requests.at(-1)?.searchParams.get("sort")).toBe("newest");
    await expect(page.getByTestId("creators-grid-loading")).toHaveCount(0);
    await page.getByRole("button", { name: "Clear filters", exact: true }).click();
    await expect.poll(() => requests.at(-1)?.searchParams.has("category")).toBe(false);
    await expect.poll(() => requests.at(-1)?.searchParams.has("tags")).toBe(false);
  });

  test("shows a recoverable error and retries the actual directory request", async ({ page }) => {
    await dismissPreferences(page);
    let attempts = 0;
    await page.route("**/api/creators/directory?**", (route) => {
      attempts += 1;
      return attempts === 1
        ? route.fulfill({ status: 503, json: { success: false } })
        : route.fulfill({ json: { success: true, creators, availableTags: tags } });
    });
    await page.goto("/creators");
    await expect(page.getByRole("alert", { name: "Creator directory error" })).toContainText(
      "Couldn't load creators"
    );
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await expect(page.getByTestId("creator-directory-card")).toHaveCount(2);
    expect(attempts).toBe(2);
    await expect(page.getByRole("alert", { name: "Creator directory error" })).toHaveCount(0);
  });

  test("ignores an obsolete response after changing sort", async ({ page }) => {
    await dismissPreferences(page);
    let releaseOld: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      releaseOld = resolve;
    });
    let finishOld: (() => void) | undefined;
    const oldFinished = new Promise<void>((resolve) => {
      finishOld = resolve;
    });
    await page.route("**/api/creators/directory?**", async (route) => {
      const sort = new URL(route.request().url()).searchParams.get("sort");
      if (sort === "trending") {
        await held;
        await route
          .fulfill({ json: { success: true, creators: [creators[1]], availableTags: tags } })
          .catch(() => {});
        finishOld?.();
        return;
      }
      await route.fulfill({
        json: {
          success: true,
          creators: sort === "newest" ? [creators[0]] : creators,
          availableTags: tags,
        },
      });
    });
    await page.goto("/creators");
    await expect(page.getByTestId("creator-directory-card")).toHaveCount(2);
    const sorts = page.getByRole("group", { name: "Sort creators" });
    const oldRequest = page.waitForRequest((request) => request.url().includes("sort=trending"));
    await sorts.getByRole("button", { name: "Trending", exact: true }).click();
    await oldRequest;
    await sorts.getByRole("button", { name: "New", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Ada Studio" })).toBeVisible();
    releaseOld?.();
    await oldFinished;
    // The late route has completed, so it must not overwrite the new results.
    await expect(page.getByTestId("creator-directory-card")).toHaveCount(1);
    await expect(page.getByRole("heading", { name: "Bea Music" })).toHaveCount(0);
    await expect(sorts.getByRole("button", { name: "New", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
  });

  test("persists preference choices and supports keyboard controls at narrow widths", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.removeItem("gfs_pref_tags");
      localStorage.removeItem("gfs_pref_quiz_dismissed");
    });
    await page.route("**/api/creators/directory?**", (route) =>
      route.fulfill({ json: { success: true, creators, availableTags: tags } })
    );
    await page.goto("/creators");
    const preferences = page.getByTestId("preference-quiz");
    await expect(preferences).toBeVisible();
    const interest = preferences.getByRole("button", { name: "Portraits", exact: true });
    await interest.focus();
    await page.keyboard.press("Space");
    await expect(interest).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("preference-quiz-save").click();
    await expect(preferences).toHaveCount(0);
    expect(
      await page.evaluate(() => JSON.parse(localStorage.getItem("gfs_pref_tags") || "[]"))
    ).toEqual(["portraits"]);
    for (const width of [320, 375, 390, 430, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const metrics = await page.locator(".gfs-directory").evaluate((element) => ({
        width: element.getBoundingClientRect().width,
        viewport: document.documentElement.clientWidth,
        scroll: document.documentElement.scrollWidth,
      }));
      expect(metrics.width).toBeLessThanOrEqual(metrics.viewport);
      expect(metrics.scroll).toBeLessThanOrEqual(metrics.viewport);
      await expect(
        page.getByRole("searchbox", { name: "Search current creator results" })
      ).toBeVisible();
    }
  });
});
