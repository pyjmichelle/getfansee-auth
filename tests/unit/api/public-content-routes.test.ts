import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { HttpError, jsonError } from "@/lib/http-errors";
const state = vi.hoisted(() => ({
  user: true,
  authError: null as unknown,
  rows: {} as Record<string, Record<string, unknown>[]>,
  fail: "",
  calls: [] as {
    table: string;
    fields: string;
    filters: Array<[string, string, unknown]>;
    pattern: string;
  }[],
}));
function client() {
  return {
    from: (table: string) => {
      if (table === "profiles" || table === "creators")
        throw new Error("private/legacy profile query forbidden");
      const call = {
        table,
        fields: "",
        filters: [] as Array<[string, string, unknown]>,
        pattern: "",
      };
      state.calls.push(call);
      const result = () => ({
        data: (state.rows[table] ?? []).filter((row) =>
          call.filters.every(([op, key, value]) =>
            op === "in"
              ? (value as unknown[]).includes(row[key])
              : op === "ilike"
                ? String(row[key]).toLowerCase() === String(value).toLowerCase()
                : row[key] === value
          )
        ),
        error: state.fail === table ? { message: "secret database detail" } : null,
      });
      const q = {
        select: (fields: string) => {
          if (fields.includes("profiles:")) throw new Error("private join forbidden");
          call.fields = fields;
          return q;
        },
        eq: (key: string, value: unknown) => {
          call.filters.push(["eq", key, value]);
          return q;
        },
        is: (key: string, value: unknown) => {
          call.filters.push(["is", key, value]);
          return q;
        },
        in: (key: string, value: unknown[]) => {
          call.filters.push(["in", key, value]);
          return q;
        },
        ilike: (key: string, value: string) => {
          call.filters.push(["ilike", key, value]);
          return q;
        },
        or: (pattern: string) => {
          call.pattern = pattern;
          return q;
        },
        range: () => q,
        limit: () => q,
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
  };
}
vi.mock("@/lib/authz", () => ({
  requireUser: async () => {
    if (!state.user) throw state.authError;
    return { user: { id: "fan" } };
  },
}));
vi.mock("@/lib/media-server", () => ({
  mediaError: (error: unknown) => jsonError(error),
  requireMediaViewer: async () => {
    if (!state.user) throw state.authError;
    return { user: { id: "fan" }, profile: { age_verified: true } };
  },
}));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdminClient: () => client() }));
vi.mock("@/lib/geo-utils", () => ({
  getVisitorCountry: async () => null,
  isCountryBlocked: () => false,
}));
vi.mock("@/lib/post-media", () => ({ getPostsMedia: async () => new Map() }));
vi.mock("@/lib/posts", () => ({
  getEligibleCreatorProfiles: async () => {
    if (state.fail === "public_creator_profiles") throw new Error("Unavailable");
    return new Map(
      (state.rows.public_creator_profiles ?? []).map((row) => [
        row.id,
        {
          id: row.id,
          display_name: row.display_name,
          avatar_url: row.avatar_url,
        },
      ])
    );
  },
  getPostAccessMap: async (rows: { id: string }[]) => new Map(rows.map((row) => [row.id, true])),
  sanitizePostForViewer: (post: unknown) => post,
}));
vi.mock("@/lib/auth-server", () => ({
  getCurrentUser: async () => (state.user ? { id: "fan" } : null),
}));
vi.mock("@/lib/supabase-route", () => ({ getSupabaseRouteHandlerClient: () => client() }));
vi.mock("@/lib/supabase-server", () => ({ createClient: () => client() }));
import { GET as search } from "@/app/api/search/route";
import { GET as tags } from "@/app/api/tags/[tag]/posts/route";
const post = (id: string, creator_id = "creator", extra = {}) => ({
  id,
  creator_id,
  title: "Portrait",
  content: "visible body",
  visibility: "free",
  media_url: "https://public/image",
  price_cents: null,
  review_status: "approved",
  deleted_at: null,
  archived_at: null,
  ...extra,
});
const request = (path: string) => new NextRequest(`http://localhost${path}`);
const tagRequest = (tag = "Art") =>
  tags(request(`/api/tags/${tag}/posts`), { params: Promise.resolve({ tag }) });
describe("public content routes after private profiles are locked", () => {
  beforeEach(() => {
    state.user = true;
    state.authError = new HttpError(401, "UNAUTHORIZED", "Authentication required");
    state.fail = "";
    state.calls = [];
    state.rows = {
      public_creator_profiles: [
        {
          id: "creator",
          display_name: "Public",
          avatar_url: null,
          email: "private",
          role: "creator",
        },
      ],
      posts: [
        post("ok"),
        post("archived", "creator", { archived_at: "2026-12-21T00:00:00Z" }),
        post("deleted", "creator", { deleted_at: "2026-01-01" }),
        post("pending", "creator", { review_status: "pending" }),
        post("banned", "banned-creator"),
      ],
      tags: [{ id: "tag", name: "Art", category: "content" }],
      post_tags: ["ok", "archived", "deleted", "pending", "banned"].map((post_id) => ({
        tag_id: "tag",
        post_id,
      })),
    };
  });
  it("search uses server projection, public creator labels, and explicit moderation/delete filters", async () => {
    const r = await search(request("/api/search?q=portrait"));
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.posts.map((p: { id: string }) => p.id)).toEqual(["ok"]);
    expect(body.posts[0].profiles).toEqual({ display_name: "Public" });
    expect(JSON.stringify(body)).not.toContain("private");
    const query = state.calls.find((x) => x.table === "posts");
    expect(query?.filters).toContainEqual(["is", "deleted_at", null]);
    expect(query?.filters).toContainEqual(["eq", "review_status", "approved"]);
    expect(state.calls.every((x) => !x.fields.includes("profiles:") && x.fields !== "*")).toBe(
      true
    );
  });
  it("tag posts preserve their creator response while dropping unavailable creators and nonapproved/deleted posts", async () => {
    const r = await tagRequest();
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.posts.map((p: { id: string }) => p.id)).toEqual(["ok"]);
    expect(body.posts[0].creator).toEqual({
      id: "creator",
      display_name: "Public",
      avatar_url: null,
    });
    expect(body.posts[0].media_url).toBeNull();
    expect(JSON.stringify(body)).not.toContain("private");
    expect(state.calls.find((x) => x.table === "posts")?.filters).toContainEqual([
      "eq",
      "review_status",
      "approved",
    ]);
  });
  it.each(["public_creator_profiles", "posts"])(
    "search query failure in %s is an error, never a simulated result",
    async (table) => {
      state.fail = table;
      const r = await search(request("/api/search?q=portrait"));
      expect(r.status).toBe(503);
      expect(await r.json()).toEqual({ success: false, error: "Search temporarily unavailable" });
    }
  );
  it.each(["tags", "post_tags", "posts", "public_creator_profiles"])(
    "tag query failure in %s is not an empty success",
    async (table) => {
      state.fail = table;
      const r = await tagRequest();
      expect(r.status).toBeGreaterThanOrEqual(500);
      expect((await r.json()).success).toBe(false);
    }
  );
  it("real empty search stays empty even when the legacy mock switch is set", async () => {
    vi.stubEnv("NEXT_PUBLIC_USE_MOCK_DATA", "true");
    state.rows.posts = [];
    state.rows.public_creator_profiles = [];
    const r = await search(request("/api/search?q=photography"));
    expect(await r.json()).toEqual({ success: true, creators: [], posts: [] });
    vi.unstubAllEnvs();
  });
  it.each(["tags", "post_tags"])("real empty %s never returns mocked posts", async (table) => {
    state.rows[table] = [];
    const r = await tagRequest();
    expect(r.status).toBe(200);
    expect((await r.json()).posts).toEqual([]);
  });
  it("preserves unauthorized status and avoids all data reads", async () => {
    state.user = false;
    expect((await search(request("/api/search?q=portrait"))).status).toBe(401);
    expect((await tagRequest()).status).toBe(401);
    expect(state.calls).toEqual([]);
  });
  it("does not query for a short search and rejects unknown types or oversized search", async () => {
    expect((await search(request("/api/search?q=a"))).status).toBe(200);
    expect((await search(request("/api/search?q=portrait&type=invalid"))).status).toBe(400);
    expect((await search(request(`/api/search?q=${"a".repeat(201)}`))).status).toBe(400);
    expect(state.calls).toEqual([]);
  });
  it("quotes filter grammar and escapes literal wildcard characters", async () => {
    const input = "x%,review_status.eq.pending_";
    const r = await search(request(`/api/search?q=${encodeURIComponent(input)}&type=posts`));
    expect(r.status).toBe(200);
    const filter = state.calls.find((x) => x.table === "posts")?.pattern;
    expect(filter).toBe(
      'title.ilike."%x\\\\%,review\\\\_status.eq.pending\\\\_%",content.ilike."%x\\\\%,review\\\\_status.eq.pending\\\\_%"'
    );
  });
  it("returns a bad request for malformed tag encoding", async () => {
    expect((await tagRequest("%zz")).status).toBe(400);
    expect(state.calls).toEqual([]);
  });
});
