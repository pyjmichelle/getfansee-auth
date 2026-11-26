import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const owner = "11111111-1111-4111-8111-111111111111";
const mediaId = "22222222-2222-4222-8222-222222222222";
const state = vi.hoisted(() => ({
  user: "fan" as string | null,
  rows: {} as Record<string, unknown>,
  fail: "",
  calls: [] as string[],
  signed: 0,
}));
vi.mock("@/lib/auth-server", () => ({
  getCurrentUser: async () => (state.user ? { id: state.user } : null),
}));
vi.mock("@/lib/subscriptions", () => ({
  resolveSubscriptionUserColumn: async () => "subscriber_id",
}));
vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdminClient: () => ({
    from: (table: string) => {
      state.calls.push(table);
      const result = () => ({
        data: state.rows[table] ?? null,
        error: state.fail === table ? { message: "sensitive failure" } : null,
      });
      const q = {
        select: () => q,
        eq: () => q,
        in: () => q,
        gt: () => q,
        limit: () => q,
        single: async () => result(),
        maybeSingle: async () => result(),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve),
      };
      return q;
    },
    storage: {
      from: () => ({
        createSignedUrl: async () => {
          state.signed++;
          return {
            data: {
              signedUrl: `https://project.supabase.co/storage/v1/object/sign/media/path?token=PRIVATE`,
            },
            error: null,
          };
        },
      }),
    },
  }),
}));
import { GET, HEAD } from "@/app/api/media/[id]/route";
const request = (headers = {}, method = "GET") =>
  new NextRequest(`https://app.test/api/media/${mediaId}`, { headers, method });
const context = { params: Promise.resolve({ id: mediaId }) };
beforeEach(() => {
  state.user = "fan";
  state.fail = "";
  state.calls = [];
  state.signed = 0;
  state.rows = {
    profiles: { id: "fan", role: "fan", is_banned: false, age_verified: false },
    post_media: {
      id: mediaId,
      post_id: "post",
      storage_bucket: "media",
      object_path: `${owner}/pending/${mediaId}/source.mp4`,
      mime_type: "video/mp4",
    },
    posts: {
      id: "post",
      creator_id: owner,
      visibility: "free",
      review_status: "approved",
      deleted_at: null,
    },
    public_creator_profiles: { id: owner, blocked_countries: [] },
    subscriptions: [{ id: "sub" }],
    purchases: [{ id: "purchase" }],
  };
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.co");
  vi.stubEnv("AGE_ASSURANCE_ENABLED", "false");
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response("0123", {
          status: 206,
          headers: {
            "Content-Length": "4",
            "Content-Range": "bytes 0-3/10",
            Location: "https://private/token",
            "Set-Cookie": "secret",
          },
        })
    )
  );
});
describe("per-request private media gateway", () => {
  it("streams a Range with private headers and never exposes signed location", async () => {
    const response = await GET(request({ Range: "bytes=0-3" }), context);
    expect(response.status).toBe(206);
    expect(await response.text()).toBe("0123");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("content-range")).toBe("bytes 0-3/10");
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(fetch).toHaveBeenCalledWith(
      expect.any(URL),
      expect.objectContaining({
        headers: { Range: "bytes=0-3" },
        redirect: "error",
        cache: "no-store",
      })
    );
  });
  it("rechecks revocation on the next byte request", async () => {
    expect((await GET(request(), context)).status).toBe(206);
    (state.rows.posts as Record<string, unknown>).deleted_at = "now";
    expect((await GET(request(), context)).status).toBe(404);
    expect(state.signed).toBe(1);
  });
  it.each([
    "profiles",
    "posts",
    "post_media",
    "public_creator_profiles",
    "subscriptions",
    "purchases",
  ])("closes %s query failures", async (table) => {
    if (table === "subscriptions")
      (state.rows.posts as Record<string, unknown>).visibility = "subscribers";
    if (table === "purchases") (state.rows.posts as Record<string, unknown>).visibility = "ppv";
    state.fail = table;
    const response = await GET(request(), context);
    expect(response.status).toBe(503);
    expect(state.signed).toBe(0);
    expect(await response.text()).not.toContain("sensitive");
  });
  it.each([
    "unauthenticated",
    "viewer banned",
    "creator missing",
    "unapproved",
    "country blocked",
    "legacy",
    "unentitled",
  ])("refuses %s before Storage", async (scenario) => {
    if (scenario === "unauthenticated") state.user = null;
    if (scenario === "viewer banned")
      (state.rows.profiles as Record<string, unknown>).is_banned = true;
    if (scenario === "creator missing") state.rows.public_creator_profiles = null;
    if (scenario === "unapproved")
      (state.rows.posts as Record<string, unknown>).review_status = "pending";
    if (scenario === "country blocked")
      state.rows.public_creator_profiles = { id: owner, blocked_countries: ["JP"] };
    if (scenario === "legacy")
      (state.rows.post_media as Record<string, unknown>).storage_bucket = null;
    if (scenario === "unentitled") {
      (state.rows.posts as Record<string, unknown>).visibility = "ppv";
      state.rows.purchases = [];
    }
    const response = await GET(request({ "x-country": "JP" }), context);
    expect([401, 404]).toContain(response.status);
    expect(state.signed).toBe(0);
  });
  it("allows live owner free draft but rejects paid draft without KYC", async () => {
    state.user = owner;
    state.rows.profiles = { role: "creator", is_banned: false, age_verified: false };
    (state.rows.posts as Record<string, unknown>).review_status = "pending";
    expect((await GET(request(), context)).status).toBe(206);
    (state.rows.posts as Record<string, unknown>).visibility = "ppv";
    expect((await GET(request(), context)).status).toBe(404);
  });
  it("authorizes HEAD and rejects multipart/malformed Range", async () => {
    expect((await HEAD(request({}, "HEAD"), context)).status).toBe(206);
    expect(fetch).toHaveBeenCalledWith(
      expect.any(URL),
      expect.objectContaining({ method: "HEAD" })
    );
    expect((await GET(request({ range: "bytes=0-1,4-5" }), context)).status).toBe(416);
  });
  it("enforces global jurisdiction and age gate even when handler called directly", async () => {
    expect((await GET(request({ "x-country": "IR" }), context)).status).toBe(451);
    vi.stubEnv("AGE_ASSURANCE_ENABLED", "true");
    expect((await GET(request({ "x-country": "GB" }), context)).status).toBe(403);
    expect(state.signed).toBe(0);
  });
});
