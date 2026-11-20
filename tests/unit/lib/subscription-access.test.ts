import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  rows: [] as Record<string, string>[],
  error: false,
}));
vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdminClient: () => {
    throw new Error("Subscription access must not use an admin client");
  },
}));
vi.mock("@/lib/auth-universal", () => ({ getCurrentUserUniversal: async () => null }));
vi.mock("@/lib/subscriptions", () => ({
  resolveSubscriptionUserColumn: async () => "subscriber_id",
  getSubscriptionUserId: () => "fan",
}));
vi.mock("@/lib/supabase-universal", () => ({
  getSupabaseUniversalClient: () => ({
    from: (table: string) => {
      const filters: ((row: Record<string, string>) => boolean)[] = [];
      const result = () => ({
        data: (table === "subscriptions" ? state.rows : []).filter((row) =>
          filters.every((filter) => filter(row))
        ),
        error: state.error ? { message: "unavailable" } : null,
      });
      const builder = {
        select: () => builder,
        eq: (key: string, value: string) => {
          filters.push((row) => row[key] === value);
          return builder;
        },
        in: (key: string, values: string[]) => {
          filters.push((row) => values.includes(row[key]));
          return builder;
        },
        gt: (key: string, value: string) => {
          filters.push((row) => Date.parse(row[key]) > Date.parse(value));
          return builder;
        },
        maybeSingle: async () => {
          const response = result();
          return { ...response, data: response.data[0] ?? null };
        },
        then: (resolve: (value: ReturnType<typeof result>) => unknown) =>
          Promise.resolve(result()).then(resolve),
      };
      return builder;
    },
  }),
}));

import { batchCheckSubscriptions, getMyPaywallState, isActiveSubscriber } from "@/lib/paywall";

const future = "2099-01-01T00:00:00.000Z";
function row(status: string, end = future, fan = "fan", creator = "creator") {
  return {
    id: "subscription",
    status,
    current_period_end: end,
    subscriber_id: fan,
    creator_id: creator,
  };
}
describe("subscription access respects remaining paid period", () => {
  beforeEach(() => {
    state.rows = [];
    state.error = false;
  });
  it.each(["active", "canceled"])(
    "retains %s access until expiry across all readers",
    async (status) => {
      state.rows = [row(status)];
      expect(await isActiveSubscriber("fan", "creator")).toBe(true);
      expect((await batchCheckSubscriptions("fan", ["creator"])).get("creator")).toBe(true);
      expect((await getMyPaywallState("fan"))?.hasActiveSubscription).toBe(true);
    }
  );
  it.each(["active", "canceled", "expired", "pending", "unknown"])(
    "denies expired %s rows",
    async (status) => {
      state.rows = [row(status, "2000-01-01T00:00:00.000Z")];
      expect(await isActiveSubscriber("fan", "creator")).toBe(false);
      expect((await batchCheckSubscriptions("fan", ["creator"])).get("creator")).toBe(false);
      expect((await getMyPaywallState("fan"))?.hasActiveSubscription).toBe(false);
    }
  );
  it.each(["expired", "pending", "unknown"])("does not grant future %s rows", async (status) => {
    state.rows = [row(status)];
    expect(await isActiveSubscriber("fan", "creator")).toBe(false);
    expect((await batchCheckSubscriptions("fan", ["creator"])).get("creator")).toBe(false);
    expect((await getMyPaywallState("fan"))?.hasActiveSubscription).toBe(false);
  });
  it("isolates fan and creator and never queries for an anonymous grant", async () => {
    state.rows = [row("canceled")];
    expect(await isActiveSubscriber("other-fan", "creator")).toBe(false);
    expect(await isActiveSubscriber("fan", "other-creator")).toBe(false);
    expect(await isActiveSubscriber(null, "creator")).toBe(false);
    expect((await batchCheckSubscriptions("other-fan", ["creator"])).get("creator")).toBe(false);
    expect((await batchCheckSubscriptions(null, ["creator"])).get("creator")).toBe(false);
    expect((await getMyPaywallState("other-fan"))?.hasActiveSubscription).toBe(false);
  });
  it("fails closed on database errors", async () => {
    state.rows = [row("canceled")];
    state.error = true;
    expect(await isActiveSubscriber("fan", "creator")).toBe(false);
    expect((await batchCheckSubscriptions("fan", ["creator"])).get("creator")).toBe(false);
    expect(await getMyPaywallState("fan")).toBe(null);
  });
});
