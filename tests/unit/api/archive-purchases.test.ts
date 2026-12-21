import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const state = vi.hoisted(() => ({
  fail: false,
  removed: false,
  blocked: false,
  fields: "",
  owner: "",
}));
vi.mock("@/lib/media-server", () => ({
  requireMediaViewer: async () => ({ user: { id: "buyer" } }),
}));
vi.mock("@/lib/geo-utils", () => ({
  getVisitorCountry: async () => "JP",
  isCountryBlocked: () => state.blocked,
}));
vi.mock("@/lib/supabase-server", () => ({
  getSupabaseServerClient: async () => ({
    from(table: string) {
      const q = {
        select(fields: string) {
          if (table === "purchases") state.fields = fields;
          return q;
        },
        eq(key: string, value: string) {
          if (key === "fan_id") state.owner = value;
          return q;
        },
        order: () => q,
        limit: async () => ({
          data: [
            {
              id: "sale",
              post_id: "post",
              paid_amount_cents: 1234,
              posts: state.removed
                ? null
                : { id: "post", creator_id: "c", title: "Archived work", content: "protected" },
            },
          ],
          error: state.fail ? { code: "42P17", message: "internal" } : null,
        }),
        in: async () => ({
          data: [{ id: "c", display_name: "Creator", blocked_countries: [] }],
          error: null,
        }),
      };
      return q;
    },
  }),
}));
import { GET } from "@/app/api/purchases/route";
const request = (owner = "buyer") =>
  GET(
    new NextRequest("https://example.test/api/purchases", {
      headers: { "X-Expected-User-Id": owner },
    })
  );
describe("purchase history preserves access via detail, not a copy of the body", () => {
  beforeEach(() =>
    Object.assign(state, { fail: false, removed: false, blocked: false, fields: "", owner: "" })
  );
  it("rejects untrusted pagination expressions", async () => {
    expect(
      (await GET(new NextRequest("https://example.test/api/purchases?cursor=or%28true%29"))).status
    ).toBe(400);
    expect(state.fields).toBe("");
  });
  it("uses buyer-scoped records and the permitted title projection", async () => {
    const result = await request();
    expect(result.headers.get("cache-control")).toContain("no-store");
    expect(state.fields).not.toContain("content");
    expect(state.owner).toBe("buyer");
    const [row] = (await result.json()).data;
    expect(row).toMatchObject({
      post_id: "post",
      paid_amount_cents: 1234,
      post: { title: "Archived work" },
    });
    expect(row.post).not.toHaveProperty("content");
  });
  it.each(["blocked", "removed"] as const)("keeps only a receipt when %s", async (reason) => {
    state[reason] = true;
    expect((await (await request()).json()).data[0]).toMatchObject({
      post: null,
      paid_amount_cents: 1234,
    });
  });
  it("rejects stale account requests before reading receipts", async () => {
    expect((await request("other")).status).toBe(409);
    expect(state.fields).toBe("");
  });
  it("never converts a failed RLS query into an empty history", async () => {
    state.fail = true;
    const result = await request();
    expect(result.status).toBe(503);
    expect(await result.text()).not.toContain("internal");
  });
});
