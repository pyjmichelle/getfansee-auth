import { beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  fail: false,
  calls: [] as string[],
  selects: [] as string[],
}));
vi.mock("@/lib/supabase-universal", () => ({
  getSupabaseUniversalClient: () => ({
    from: (table: string) => {
      state.calls.push(table);
      const filters: Array<(row: Record<string, unknown>) => boolean> = [];
      const result = () => ({
        data: (table === "public_creator_profiles" ? state.rows : []).filter((row) =>
          filters.every((f) => f(row))
        ),
        error:
          state.fail && table === "public_creator_profiles" ? { message: "unavailable" } : null,
      });
      const q = {
        select: (fields: string) => {
          state.selects.push(fields);
          return q;
        },
        eq: (key: string, value: unknown) => {
          filters.push((row) => row[key] === value);
          return q;
        },
        order: () => q,
        maybeSingle: async () => {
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
import { getCreator, listCreators, CreatorLookupError } from "@/lib/creators";
const creator = {
  id: "creator",
  display_name: "Public",
  avatar_url: null,
  bio: null,
  created_at: "2026-01-01",
  subscription_price_cents: 1200,
  category: "Art",
  is_verified: true,
  is_founding_creator: false,
  email: "private",
  age_verified: true,
};
describe("public creator reads", () => {
  beforeEach(() => {
    state.rows = [];
    state.fail = false;
    state.calls = [];
    state.selects = [];
  });
  it("lists only whitelisted projection fields and retains cents without private extras", async () => {
    state.rows = [creator];
    expect(await listCreators()).toEqual([
      {
        id: "creator",
        display_name: "Public",
        username: null,
        avatar_url: undefined,
        bio: undefined,
        created_at: "2026-01-01",
        subscription_price_cents: 1200,
        category: "Art",
        is_verified: true,
        is_founding_creator: false,
      },
    ]);
    expect(state.calls).toEqual(["public_creator_profiles"]);
    expect(state.selects).not.toContain("*");
  });
  it("loads details from the projection without querying private profiles or stale creators", async () => {
    state.rows = [creator];
    const value = await getCreator("creator");
    expect(value?.subscription_price_cents).toBe(1200);
    expect(value).not.toHaveProperty("email");
    expect(state.calls).toEqual([
      "public_creator_profiles",
      "creator_external_links",
      "creator_tags",
    ]);
  });
  it("cannot revive a missing or banned creator through legacy fallback", async () => {
    expect(await getCreator("banned")).toBe(null);
    expect(state.calls).toEqual(["public_creator_profiles"]);
  });
  it("returns a real failure when the public projection is unavailable", async () => {
    state.rows = [creator];
    state.fail = true;
    await expect(getCreator("creator")).rejects.toBeInstanceOf(CreatorLookupError);
    expect(await listCreators()).toBe(null);
    expect(state.calls.every((x) => x === "public_creator_profiles")).toBe(true);
  });
  it.each([0, null])(
    "preserves explicit zero and unknown price %s without inventing a price",
    async (price) => {
      state.rows = [{ ...creator, subscription_price_cents: price }];
      expect((await listCreators())?.[0].subscription_price_cents).toBe(price);
      expect((await getCreator("creator"))?.subscription_price_cents).toBe(price);
    }
  );
  it("returns the stored public handle and never derives one from the display name", async () => {
    state.rows = [{ ...creator, username: "real_creator" }];
    expect((await getCreator("creator"))?.username).toBe("real_creator");
    state.rows = [creator];
    expect((await getCreator("creator"))?.username).toBe(null);
  });
});
