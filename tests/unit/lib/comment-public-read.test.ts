import { beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  subscriptions: [] as Record<string, unknown>[],
  failSubscriptions: false,
  failPurchases: false,
  purchases: [] as Record<string, unknown>[],
  calls: [] as string[],
  writes: [] as Record<string, unknown>[],
}));
vi.mock("@/lib/subscriptions", () => ({
  resolveSubscriptionUserColumn: async () => "subscriber_id",
}));
vi.mock("@/lib/supabase-universal", () => ({
  getSupabaseUniversalClient: () => ({
    from: (table: string) => {
      state.calls.push(table);
      if (table === "profiles") throw new Error("private profile access forbidden");
      const filters: Array<(r: Record<string, unknown>) => boolean> = [];
      const data = () => {
        if (table === "posts") return [{ id: "post", creator_id: "creator" }];
        if (table === "subscriptions") return state.subscriptions;
        if (table === "purchases") return state.purchases;
        if (table === "public_profile_labels")
          return [{ id: "fan", display_name: "Public fan", avatar_url: null, email: "private" }];
        if (table === "post_comments")
          return [
            {
              id: "comment",
              post_id: "post",
              user_id: "fan",
              content: "Hello",
              created_at: "2026-01-01",
            },
          ];
        return [];
      };
      const result = () => ({
        data: data().filter((r) => filters.every((f) => f(r))),
        count: 1,
        error:
          (state.failSubscriptions && table === "subscriptions") ||
          (state.failPurchases && table === "purchases")
            ? { message: "unavailable" }
            : null,
      });
      const q = {
        select: () => q,
        eq: (key: string, val: unknown) => {
          filters.push((r) => r[key] === val);
          return q;
        },
        in: (key: string, val: unknown[]) => {
          filters.push((r) => val.includes(r[key]));
          return q;
        },
        gt: (key: string, val: string) => {
          filters.push((r) => Date.parse(String(r[key])) > Date.parse(val));
          return q;
        },
        order: () => q,
        range: () => q,
        insert: (row: Record<string, unknown>) => {
          state.writes.push(row);
          return q;
        },
        single: async () => {
          const r = result();
          return { ...r, data: r.data[0] ?? null };
        },
        then: (resolve: (r: ReturnType<typeof result>) => unknown) =>
          Promise.resolve(result()).then(resolve),
      };
      return q;
    },
  }),
}));
import { createComment, getPostComments } from "@/lib/comments";
describe("comments public labels and remaining subscription period", () => {
  beforeEach(() => {
    state.subscriptions = [];
    state.purchases = [];
    state.failSubscriptions = false;
    state.failPurchases = false;
    state.calls = [];
    state.writes = [];
  });
  it("reads labels only from the restricted public projection", async () => {
    const result = await getPostComments("post");
    expect(result.comments[0].user).toEqual({ display_name: "Public fan", avatar_url: undefined });
    expect(state.calls).toEqual(["post_comments", "public_profile_labels"]);
    expect(JSON.stringify(result)).not.toContain("private");
  });
  it.each(["active", "canceled"])("permits %s while its period remains", async (status) => {
    state.subscriptions = [
      {
        id: "sub",
        subscriber_id: "fan",
        creator_id: "creator",
        status,
        current_period_end: "2099-01-01",
      },
    ];
    expect((await createComment("post", "fan", "Hello")).user.display_name).toBe("Public fan");
    expect(state.writes).toEqual([{ post_id: "post", user_id: "fan", content: "Hello" }]);
    expect(state.calls).toContain("public_profile_labels");
  });
  it.each(["active", "canceled", "pending"])(
    "does not grant an expired %s subscription",
    async (status) => {
      state.subscriptions = [
        {
          id: "sub",
          subscriber_id: "fan",
          creator_id: "creator",
          status,
          current_period_end: "2000-01-01",
        },
      ];
      await expect(createComment("post", "fan", "Hello")).rejects.toThrow("must be subscribed");
      expect(state.writes).toEqual([]);
    }
  );
  it("fails closed on query errors even if a malformed response includes data", async () => {
    state.failSubscriptions = true;
    state.failPurchases = true;
    state.subscriptions = [
      {
        id: "sub",
        subscriber_id: "fan",
        creator_id: "creator",
        status: "active",
        current_period_end: "2099-01-01",
      },
    ];
    state.purchases = [{ id: "purchase", fan_id: "fan", post_id: "post" }];
    await expect(createComment("post", "fan", "Hello")).rejects.toThrow("must be subscribed");
    expect(state.writes).toEqual([]);
  });
});
