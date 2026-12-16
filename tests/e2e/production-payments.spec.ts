import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { setupTestFixtures, teardownTestFixtures } from "./shared/fixtures";
import { injectSupabaseSession, seedPaidSubscribeFixture } from "./shared/helpers";

test("production refuses synthetic payments without changing balances or entitlements", async ({
  page,
  baseURL,
}) => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  for (const endpoint of [url, baseURL!]) {
    expect(["localhost", "127.0.0.1"]).toContain(new URL(endpoint).hostname);
  }
  const db = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const fixtures = await setupTestFixtures();
  const { fan, creator, posts } = fixtures;
  const creatorId = creator.userId;
  try {
    await seedPaidSubscribeFixture(creator.email, fan.email, { walletCents: fan.walletBalance });
    await injectSupabaseSession(page, fan.email, fan.password, baseURL!);

    async function expectUnchanged() {
      const wallet = await db
        .from("wallet_accounts")
        .select("available_balance_cents, pending_balance_cents")
        .eq("user_id", fan.userId)
        .single()
        .throwOnError();
      expect(wallet.data).toEqual({
        available_balance_cents: fan.walletBalance,
        pending_balance_cents: 0,
      });
      for (const [table, column] of [
        ["subscriptions", "subscriber_id"],
        ["purchases", "fan_id"],
        ["consumption_orders", "fan_id"],
        ["tips", "fan_id"],
      ]) {
        const rows = await db.from(table).select(column).eq(column, fan.userId).throwOnError();
        expect(rows.data, table).toEqual([]);
      }
    }

    const status = await page.request.get(`/api/subscription/status?creatorId=${creatorId}`);
    expect(status.status()).toBe(200);
    expect(await status.json()).toMatchObject({ isSubscribed: false });
    await expectUnchanged();
    for (const [path, data] of [
      ["/api/subscribe", { creatorId }],
      ["/api/unlock", { postId: posts.ppv.id, priceCents: posts.ppv.priceCents }],
      ["/api/tip", { creatorId, amountCents: 100, clientNonce: crypto.randomUUID() }],
      ["/api/wallet/recharge", { amount: 10 }],
    ] as const) {
      await test.step(path, async () => {
        const response = await page.request.post(path, { data });
        expect(response.status()).toBe(403);
        expect(await response.json()).toMatchObject({
          success: false,
          error: expect.stringContaining("not available during the Alpha"),
        });
        await expectUnchanged();
      });
    }
  } finally {
    await teardownTestFixtures(fixtures);
  }
});
