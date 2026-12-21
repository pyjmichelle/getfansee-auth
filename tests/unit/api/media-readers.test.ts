import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { HttpError } from "@/lib/http-errors";
const state = vi.hoisted(() => ({
  userId: "owner",
  error: null as unknown,
  fail: "",
  entitled: false,
  ageVerified: true,
  rows: {} as Record<string, Record<string, unknown>[]>,
  calls: [] as { table: string; fields: string; filters: [string, unknown][] }[],
}));
function client() {
  return {
    from(table: string) {
      const call = { table, fields: "", filters: [] as [string, unknown][] };
      state.calls.push(call);
      const comparisons: [string, string, string][] = [];
      let first = 0,
        last = 999;
      const q = {
        select(fields: string) {
          call.fields = fields;
          return q;
        },
        eq(key: string, value: unknown) {
          call.filters.push([key, value]);
          return q;
        },
        is(key: string, value: unknown) {
          call.filters.push([key, value]);
          return q;
        },
        in() {
          return q;
        },
        neq() {
          return q;
        },
        gte(key: string, value: string) {
          comparisons.push([key, ">=", value]);
          return q;
        },
        lt(key: string, value: string) {
          comparisons.push([key, "<", value]);
          return q;
        },
        order() {
          return q;
        },
        or() {
          return q;
        },
        limit() {
          return q;
        },
        range(a: number, b: number) {
          first = a;
          last = b;
          return q;
        },
        then(resolve: (r: unknown) => unknown) {
          return Promise.resolve({
            data: (state.rows[table] ?? [])
              .filter(
                (row) =>
                  call.filters.every(([key, value]) => row[key] === value) &&
                  comparisons.every(([key, op, value]) =>
                    op === ">=" ? String(row[key]) >= value : String(row[key]) < value
                  )
              )
              .slice(first, last + 1),
            count: 0,
            error: state.fail === table ? { message: "private source detail" } : null,
          }).then(resolve);
        },
      };
      return q;
    },
  };
}
vi.mock("@/lib/media-server", () => ({
  requireMediaViewer: async () => {
    if (state.error) throw state.error;
    return {
      user: { id: state.userId },
      profile: { role: "creator", age_verified: state.ageVerified },
    };
  },
}));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdminClient: client }));
vi.mock("@/lib/supabase-route", () => ({ getSupabaseRouteHandlerClient: client }));
vi.mock("@/lib/geo-utils", () => ({
  getVisitorCountry: async () => null,
  isCountryBlocked: () => false,
}));
vi.mock("@/lib/posts", () => ({
  getEligibleCreatorProfiles: async () => new Map([["owner", { display_name: "Owner" }]]),
  getPostAccessMap: async (
    rows: { id: string; visibility: string; creator_id: string }[],
    userId: string
  ) =>
    new Map(
      rows.map((row) => [
        row.id,
        row.creator_id === userId || row.visibility === "free" || state.entitled,
      ])
    ),
}));
vi.mock("@/lib/post-media", () => ({
  getPostsMedia: async (ids: string[]) =>
    new Map(ids.map((id) => [id, [{ media_url: "/api/media/media-id" }]])),
}));
import { GET as search } from "@/app/api/search/route";
import { GET as statsRoute } from "@/app/api/creator/stats/route";
import { GET as analytics } from "@/app/api/creator/analytics/route";
import { getRecentPosts, getCreatorStats, getCreatorChartData } from "@/lib/creator-stats";
const request = (url: string) => new NextRequest(`http://localhost${url}`);
const post = (id: string, extra = {}) => ({
  id,
  creator_id: "owner",
  title: "Public title",
  content: "secret keyword",
  visibility: "ppv",
  price_cents: 1250,
  likes_count: 7,
  created_at: "2026-11-26",
  deleted_at: null,
  archived_at: null,
  review_status: "approved",
  media_url: "https://storage/token-secret",
  ...extra,
});
describe("media reader service boundaries", () => {
  beforeEach(() => {
    state.error = null;
    state.userId = "fan";
    state.fail = "";
    state.entitled = false;
    state.ageVerified = true;
    state.calls = [];
    state.rows = { posts: [post("paid")], public_creator_profiles: [] };
  });
  it("does not match or count inaccessible paid body", async () => {
    const res = await search(request("/api/search?q=secret&type=posts"));
    expect(res.status).toBe(200);
    expect((await res.json()).posts).toEqual([]);
  });
  it("allows public title matching without returning locked body or legacy media", async () => {
    const res = await search(request("/api/search?q=public&type=posts"));
    const body = await res.json();
    expect(body.posts[0].content).toBe("");
    expect(JSON.stringify(body)).not.toContain("token-secret");
    expect(body).not.toHaveProperty("count");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });
  it("paginates past a full page of inaccessible body-only hits", async () => {
    state.rows.posts = [
      ...Array.from({ length: 100 }, (_, i) => post(`hidden-${i}`)),
      post("visible", { visibility: "free" }),
    ];
    const response = await search(request("/api/search?q=secret&type=posts"));
    expect((await response.json()).posts.map((row: { id: string }) => row.id)).toEqual(["visible"]);
  });
  it("allows entitled body matching", async () => {
    state.entitled = true;
    const res = await search(request("/api/search?q=secret&type=posts"));
    expect((await res.json()).posts[0].content).toBe("secret keyword");
  });

  it("preserves an entitled buyer's paid search without imposing Creator KYC", async () => {
    state.entitled = true;
    state.ageVerified = false;
    const res = await search(request("/api/search?q=secret&type=posts"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.posts).toHaveLength(1);
    expect(body.posts[0].content).toBe("secret keyword");
    expect(JSON.stringify(body)).not.toContain("token-secret");
  });

  it("retains the Creator KYC condition for the owner's paid body search", async () => {
    state.userId = "owner";
    state.ageVerified = false;
    const res = await search(request("/api/search?q=secret&type=posts"));
    expect(res.status).toBe(200);
    expect((await res.json()).posts).toEqual([]);
  });
  it.each([
    new HttpError(403, "FORBIDDEN_BANNED", "Account is banned"),
    new HttpError(404, "PROFILE_NOT_FOUND", "Profile missing"),
    new HttpError(503, "UNAVAILABLE", "Unavailable"),
  ])("preserves strict viewer failures", async (error) => {
    state.error = error;
    expect((await search(request("/api/search?q=secret"))).status).toBe(error.status);
    expect(state.calls).toEqual([]);
  });
  it("preserves banned and missing Creator failures across all private helpers", async () => {
    state.userId = "owner";
    for (const error of [
      new HttpError(403, "FORBIDDEN_BANNED", "Banned"),
      new HttpError(404, "PROFILE_NOT_FOUND", "Missing"),
      new HttpError(503, "UNAVAILABLE", "Unavailable"),
    ]) {
      state.error = error;
      for (const fn of [getRecentPosts, getCreatorStats, getCreatorChartData])
        await expect(fn("owner")).rejects.toMatchObject({ status: error.status });
      const res = await statsRoute(request("/api/creator/stats"));
      expect(res.status).toBe(error.status);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }
    expect(state.calls).toEqual([]);
  });
  it("denies all private stats helpers for peer ids before source access", async () => {
    for (const fn of [getRecentPosts, getCreatorStats, getCreatorChartData])
      await expect(fn("owner")).rejects.toMatchObject({ status: 403 });
    expect(state.calls).toEqual([]);
  });
  it("returns actual likes, actual paid cents and gateway media for own recent posts", async () => {
    state.userId = "owner";
    state.rows.purchases = [{ id: "purchase", post_id: "paid", paid_amount_cents: 9999 }];
    state.rows.consumption_orders = [
      { creator_id: "owner", kind: "ppv", reversed_at: null, creator_net_cents: 1234 },
    ];
    const rows = await getRecentPosts("owner");
    expect(rows[0]).toMatchObject({
      mediaUrl: "/api/media/media-id",
      likes: 7,
      revenue: 12.34,
      price: 12.5,
    });
    expect(state.calls.find((c) => c.table === "posts")?.fields).not.toContain("post_media");
  });
  it("uses unreversed order net cents, including unsettled earnings, without deposits or payouts", async () => {
    state.userId = "owner";
    const now = new Date().toISOString();
    state.rows.consumption_orders = [
      { creator_id: "owner", reversed_at: null, creator_net_cents: 1234, created_at: now },
      { creator_id: "owner", reversed_at: now, creator_net_cents: 9999, created_at: now },
      { creator_id: "peer", reversed_at: null, creator_net_cents: 8888, created_at: now },
    ];
    const stats = await getCreatorStats("owner");
    expect(stats.revenue).toEqual({ value: 12.34, change: null, trend: null });
    expect(
      state.calls.some(
        (call) =>
          call.table === "wallet_accounts" ||
          call.table === "creator_ledger" ||
          call.table === "transactions"
      )
    ).toBe(false);
    expect(stats.visitors).toMatchObject({ value: 0, metric: "profile_views" });
    const chart = await getCreatorChartData("owner");
    expect(chart.reduce((sum, row) => sum + row.revenue, 0)).toBe(12.34);
  });
  it("uses the exact current/prior time boundary and rejects cent sum overflow", async () => {
    state.userId = "owner";
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-11-26T12:00:00.000Z"));
      state.rows.consumption_orders = [
        {
          creator_id: "owner",
          reversed_at: null,
          creator_net_cents: 200,
          created_at: "2026-10-27T12:00:00.000Z",
        },
        {
          creator_id: "owner",
          reversed_at: null,
          creator_net_cents: 100,
          created_at: "2026-10-27T11:59:59.999Z",
        },
      ];
      expect((await getCreatorStats("owner")).revenue).toEqual({
        value: 2,
        change: 100,
        trend: "up",
      });
      state.rows.consumption_orders = [Number.MAX_SAFE_INTEGER, 1].map((creator_net_cents) => ({
        creator_id: "owner",
        reversed_at: null,
        creator_net_cents,
        created_at: "2026-11-25T00:00:00.000Z",
      }));
      await expect(getCreatorStats("owner")).rejects.toMatchObject({ status: 503 });
    } finally {
      vi.useRealTimers();
    }
  });
  it("rejects fractional and unsafe source cents rather than inventing amounts", async () => {
    state.userId = "owner";
    for (const cents of [0.5, Number.MAX_SAFE_INTEGER + 1, -1]) {
      state.rows.consumption_orders = [
        {
          creator_id: "owner",
          reversed_at: null,
          creator_net_cents: cents,
          created_at: new Date().toISOString(),
        },
      ];
      await expect(getCreatorStats("owner")).rejects.toMatchObject({ status: 503 });
    }
  });
  it("does not turn a ledger source outage into zero earnings", async () => {
    state.userId = "owner";
    state.fail = "consumption_orders";
    await expect(getCreatorStats("owner")).rejects.toMatchObject({ status: 503 });
    expect(state.calls[0]).toMatchObject({ table: "consumption_orders" });
  });
  it("makes missing post schema an outage", async () => {
    state.fail = "posts";
    expect((await search(request("/api/search?q=public"))).status).toBe(503);
    state.userId = "owner";
    await expect(getRecentPosts("owner")).rejects.toMatchObject({ status: 503 });
  });
  it("fails analytics rather than fabricating zero on source failure", async () => {
    state.userId = "owner";
    state.fail = "creator_daily_stats";
    const res = await analytics(request("/api/creator/analytics"));
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).not.toContain("private source detail");
  });
  it("analytics returns owner-scoped gateway thumbnail without selecting body", async () => {
    state.userId = "owner";
    const res = await analytics(request("/api/creator/analytics?creatorId=peer"));
    expect(res.status).toBe(200);
    expect((await res.json()).analytics.topPosts[0].thumbnail).toBe("/api/media/media-id");
    const call = state.calls.find((c) => c.table === "posts");
    expect(call?.fields).not.toContain("content");
    expect(call?.filters).toContainEqual(["creator_id", "owner"]);
  });
});
