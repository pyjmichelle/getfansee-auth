import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: { id: "fan", email: "fan@example.com" } as { id: string; email: string } | null,
  rows: [] as Record<string, unknown>[],
  subscriptions: new Map<string, boolean>(),
  purchases: new Map<string, boolean>(),
  filters: [] as [string, unknown][],
  country: null as string | null,
  blocked: false,
  creatorError: false,
  postError: false,
  postThrows: false,
  adminThrows: false,
  creatorMissing: false,
  creatorThrows: false,
  creatorProfiles: [] as Record<string, unknown>[],
  creatorLookups: 0,
  viewerBanned: false,
  viewerMissing: false,
  viewerError: false,
  viewerAgeVerified: true,
  rpc: vi.fn(),
  update: vi.fn(),
}));

function query(table: string) {
  if (table === "posts" && state.postThrows) throw new Error("posts connection failed");
  if (table === "public_creator_profiles") {
    state.creatorLookups++;
    if (state.creatorThrows) throw new Error("connection failed");
  }
  const eligibleCreators = () =>
    state.creatorMissing
      ? []
      : state.creatorProfiles.filter((profile) => profile.role === "creator" && !profile.is_banned);

  const builder = {
    select: vi.fn().mockReturnThis(),
    update: state.update.mockReturnThis(),
    eq: vi.fn((key: string, value: unknown) => {
      state.filters.push([key, value]);
      return builder;
    }),
    is: vi.fn((key: string, value: unknown) => {
      state.filters.push([key, value]);
      return builder;
    }),
    in: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    range: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    single: vi.fn(() =>
      Promise.resolve({
        data:
          table === "profiles"
            ? state.viewerMissing
              ? null
              : {
                  id: state.user?.id,
                  role: state.user?.id === "creator" ? "creator" : "fan",
                  is_banned: state.viewerBanned,
                  age_verified: state.viewerAgeVerified,
                }
            : table === "public_creator_profiles"
              ? state.creatorMissing
                ? null
                : { blocked_countries: ["JP"] }
              : state.rows.find((row) => !row.deleted_at),
        error:
          table === "profiles" && state.viewerError
            ? { message: "private source failure" }
            : table === "public_creator_profiles" && state.creatorError
              ? { message: "unavailable" }
              : table === "posts" && state.postError
                ? { message: "query failed" }
                : null,
      })
    ),
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({
        data:
          table === "posts"
            ? state.rows
            : table === "public_creator_profiles" && !state.creatorMissing
              ? eligibleCreators()
              : [],
        error:
          table === "public_creator_profiles" && state.creatorError
            ? { message: "unavailable" }
            : table === "posts" && state.postError
              ? { message: "query failed" }
              : null,
      }).then(resolve),
  };
  return builder;
}
vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdminClient: () => {
    if (state.adminThrows) throw new Error("admin unavailable");
    return { from: query, rpc: state.rpc };
  },
}));
vi.mock("@/lib/supabase-server", () => ({ getSupabaseServerClient: () => ({ from: query }) }));
vi.mock("@/lib/auth-server", () => ({ getCurrentUser: () => Promise.resolve(state.user) }));
vi.mock("@/lib/profile-server", () => ({ getProfile: vi.fn() }));
vi.mock("@/lib/geo-utils", () => ({
  getVisitorCountry: () => state.country,
  isCountryBlocked: () => state.blocked,
}));
vi.mock("@/lib/paywall", () => ({
  batchCheckSubscriptions: () => Promise.resolve(state.subscriptions),
  batchCheckPurchases: () => Promise.resolve(state.purchases),
}));
vi.mock("@/lib/post-media", () => ({
  getPostMedia: async () => [
    {
      id: "video",
      media_url: "/api/media/video",
      media_type: "video",
      file_name: "video.mp4",
      file_size: 100,
      sort_order: 0,
      watermarked_path: null,
    },
  ],
  getPostsMedia: (ids: string[]) =>
    Promise.resolve(
      new Map(
        ids.map((id) => [
          id,
          [
            {
              id: "video",
              media_url: "/api/media/video",
              preview_url: "https://private/full-preview",
              watermarked_path: "https://private/watermark",
              media_type: "video",
              file_name: "video.mp4",
              file_size: 100,
              sort_order: 0,
            },
          ],
        ])
      )
    ),
}));

import {
  deletePost,
  updatePost,
  getPost,
  getPostAccessMap,
  listCreatorPosts,
  listFeed,
  sanitizePostForViewer,
} from "@/lib/posts";
import { GET } from "@/app/api/posts/[id]/route";
import { NextRequest } from "next/server";

const paidPost = (visibility = "ppv") => ({
  id: "paid",
  creator_id: "creator",
  title: "Public title",
  content: "paid secret body",
  media_url: "https://private/original",
  visibility,
  price_cents: 100,
  preview_enabled: true,
  review_status: "approved",
  created_at: "2026-01-01",
});

beforeEach(() => {
  state.user = { id: "fan", email: "fan@example.com" };
  state.rows = [paidPost()];
  state.subscriptions.clear();
  state.purchases.clear();
  state.filters = [];
  state.country = null;
  state.blocked = false;
  state.creatorError = false;
  state.postError = false;
  state.postThrows = false;
  state.adminThrows = false;
  state.creatorMissing = false;
  state.creatorThrows = false;
  state.creatorLookups = 0;
  state.viewerBanned = false;
  state.viewerMissing = false;
  state.viewerError = false;
  state.viewerAgeVerified = true;
  state.creatorProfiles = [{ id: "creator", role: "creator", blocked_countries: ["JP"] }];
});

function expectLocked(post: unknown) {
  const json = JSON.stringify(post);
  expect(json).not.toContain("paid secret body");
  expect(json).not.toContain("https://private/");
  expect(post).toMatchObject({
    id: "paid",
    title: "Public title",
    is_locked: true,
    content: "",
    media_url: null,
  });
}

describe("server-enforced content boundaries", () => {
  it("strips every original media source including video and watermark paths", () => {
    expectLocked(
      sanitizePostForViewer(
        {
          ...paidPost(),
          preview_url: "https://private/legacy-preview",
          watermarked_path: "https://private/legacy-watermark",
          media: [
            {
              media_url: "https://private/video",
              preview_url: "https://private/preview",
              watermarked_path: "https://private/watermark",
            },
          ],
        },
        false
      )
    );
  });
  it("feed never serializes gated content even when preview_enabled=true", async () => {
    const posts = await listFeed(20, 0, null);
    expect(posts).toHaveLength(1);
    expectLocked(posts[0]);
    expect(state.filters).toContainEqual(["deleted_at", null]);
    expect(state.filters).toContainEqual(["review_status", "approved"]);
  });
  it("creator listings redact legacy and nested URLs for unpaid visitors", async () => {
    const posts = await listCreatorPosts("creator", null);
    expectLocked(posts[0]);
    expect(state.filters).toContainEqual(["review_status", "approved"]);
  });
  it.each(["free", "purchased", "owner", "subscriber"])(
    "preserves authorized %s feed content",
    async (access) => {
      if (access === "free") state.rows = [paidPost("free")];
      if (access === "purchased") state.purchases.set("paid", true);
      if (access === "owner") state.user = { id: "creator", email: "creator@example.com" };
      if (access === "subscriber") {
        state.rows = [paidPost("subscribers")];
        state.subscriptions.set("creator", true);
      }
      const posts = await listFeed(20, 0, null);
      expect(posts[0]).toMatchObject({
        content: "paid secret body",
        media_url: null,
        is_locked: false,
      });
      expect(posts[0].media?.[0].media_url).toBe("/api/media/video");
    }
  );
  it("does not treat an invalid zero-price PPV as subscription content", async () => {
    state.subscriptions.set("creator", true);
    expect(
      (
        await getPostAccessMap([{ id: "paid", creator_id: "creator", visibility: "ppv" }], "fan")
      ).get("paid")
    ).toBe(false);
  });
  it("owner can see pending own creator posts", async () => {
    state.user = { id: "creator", email: "creator@example.com" };
    state.rows = [{ ...paidPost(), review_status: "pending" }];
    const posts = await listCreatorPosts("creator", null);
    expect(posts[0].content).toBe("paid secret body");
    expect(state.filters).not.toContainEqual(["review_status", "approved"]);
  });
  it("detail redacts unpaid content and requires a nondeleted row", async () => {
    const response = await GET(new NextRequest("http://localhost/api/posts/paid"), {
      params: Promise.resolve({ id: "paid" }),
    });
    expect(response.status).toBe(200);
    expectLocked((await response.json()).post);
    expect(state.filters).toContainEqual(["deleted_at", null]);
  });
  it.each(["pending", "rejected"])(
    "detail refuses %s content to a non-owner even with purchase",
    async (review_status) => {
      state.rows = [{ ...paidPost(), review_status }];
      state.purchases.set("paid", true);
      const response = await GET(new NextRequest("http://localhost/api/posts/paid"), {
        params: Promise.resolve({ id: "paid" }),
      });
      expect(response.status).toBe(404);
    }
  );
  it("detail respects subscription helper denial for an expired subscriber", async () => {
    state.rows = [paidPost("subscribers")];
    const response = await GET(new NextRequest("http://localhost/api/posts/paid"), {
      params: Promise.resolve({ id: "paid" }),
    });
    expectLocked((await response.json()).post);
  });
  it("detail refuses access from a creator-blocked country", async () => {
    state.country = "JP";
    state.blocked = true;
    state.purchases.set("paid", true);
    const response = await GET(new NextRequest("http://localhost/api/posts/paid"), {
      params: Promise.resolve({ id: "paid" }),
    });
    expect(response.status).toBe(404);
  });
  it("detail fails closed when geographic restriction lookup fails", async () => {
    state.country = "JP";
    state.creatorError = true;
    const response = await GET(new NextRequest("http://localhost/api/posts/paid"), {
      params: Promise.resolve({ id: "paid" }),
    });
    expect(response.status).toBe(503);
  });
});

describe("detail failure and production fallback boundaries", () => {
  const detail = (id = "paid") =>
    GET(new NextRequest(`http://localhost/api/posts/${id}`), {
      params: Promise.resolve({ id }),
    });

  it("requires authentication before any post lookup", async () => {
    state.user = null;
    expect((await detail()).status).toBe(401);
    expect(state.filters).toEqual([]);
  });

  it("does not return a soft-deleted post even to its owner", async () => {
    state.user = { id: "creator", email: "creator@example.com" };
    state.rows = [{ ...paidPost(), deleted_at: "2026-11-20T00:00:00Z" }];
    expect((await detail()).status).toBe(404);
    expect(state.filters).toContainEqual(["deleted_at", null]);
  });

  it("does not synthesize mock data when the database has no matching post", async () => {
    state.rows = [];
    const response = await detail("mock-post-1");
    expect(response.status).toBe(404);
    expect(await response.json()).not.toHaveProperty("post");
  });

  it("does not return content when a post query reports failure", async () => {
    state.postError = true;
    const response = await detail();
    expect(response.status).toBe(503);
    expect(await response.json()).not.toHaveProperty("post");
  });

  it("reports unavailable admin lookup rather than falling back to mock success", async () => {
    state.adminThrows = true;
    const response = await detail("mock-post-1");
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      success: false,
      error: "Media temporarily unavailable",
      code: "MEDIA_UNAVAILABLE",
    });
  });

  it("returns owner content for an existing pending post", async () => {
    state.user = { id: "creator", email: "creator@example.com" };
    state.rows = [{ ...paidPost(), review_status: "pending" }];
    const response = await detail();
    expect(response.status).toBe(200);
    expect((await response.json()).post.content).toBe("paid secret body");
  });
});

describe("country-independent public creator eligibility", () => {
  const detail = () =>
    GET(new NextRequest("http://localhost/api/posts/paid"), {
      params: Promise.resolve({ id: "paid" }),
    });

  // Fixtures model the existing public_creator_profiles view's role/ban predicate.
  it.each([null, "US"])(
    "excludes banned, noncreator and missing creators with country %s",
    async (country) => {
      state.country = country;
      state.rows = [paidPost("free")];
      for (const profiles of [
        [{ id: "creator", role: "creator", is_banned: true }],
        [{ id: "creator", role: "fan", is_banned: false }],
        [],
      ]) {
        state.creatorProfiles = profiles;
        expect(await listCreatorPosts("creator", country)).toEqual([]);
        expect(await listFeed(20, 0, country)).toEqual([]);
        const response = await detail();
        expect(response.status).toBe(404);
        expect(await response.json()).toEqual({ success: false, error: "Post not found" });
      }
      expect(state.creatorLookups).toBe(9);
    }
  );

  it.each([null, "US"])(
    "fails explicitly on query error or thrown lookup with country %s",
    async (country) => {
      state.country = country;
      for (const failure of ["result", "throw"]) {
        state.creatorError = failure === "result";
        state.creatorThrows = failure === "throw";
        await expect(listCreatorPosts("creator", country)).rejects.toThrow(
          "Creator eligibility lookup unavailable"
        );
        await expect(listFeed(20, 0, country)).rejects.toThrow(
          "Creator eligibility lookup unavailable"
        );
        const response = await detail();
        expect(response.status).toBe(503);
        expect(await response.json()).toEqual({
          success: false,
          error: "Service temporarily unavailable",
        });
      }
    }
  );

  it.each([null, "US"])("preserves eligible free content with country %s", async (country) => {
    state.country = country;
    state.rows = [paidPost("free")];
    for (const posts of [
      await listCreatorPosts("creator", country),
      await listFeed(20, 0, country),
    ]) {
      expect(posts).toHaveLength(1);
      expect(posts[0]).toMatchObject({
        content: "paid secret body",
        media_url: null,
        is_locked: false,
      });
    }
    const response = await detail();
    expect(response.status).toBe(200);
    expect((await response.json()).post.content).toBe("paid secret body");
  });

  it("filters missing creators per post without hiding other eligible feed posts", async () => {
    state.rows = [
      paidPost("free"),
      { ...paidPost("free"), id: "other", creator_id: "unavailable" },
    ];
    expect((await listFeed(20, 0, null)).map((post) => post.id)).toEqual(["paid"]);
  });

  it("still denies geo-blocked public listings while unknown country preserves existing geo policy", async () => {
    state.blocked = true;
    expect(await listCreatorPosts("creator", "JP")).toEqual([]);
    expect(await listFeed(20, 0, "JP")).toEqual([]);
    expect(await listCreatorPosts("creator", null)).toHaveLength(1);
    expect(await listFeed(20, 0, null)).toHaveLength(1);
  });

  it.each(["draft", "pending", "rejected"])(
    "rejects owner detail access to %s when creator eligibility is unavailable",
    async (review_status) => {
      state.user = { id: "creator", email: "creator@example.com" };
      state.rows = [{ ...paidPost(), review_status }];
      state.country = "JP";
      state.blocked = true;
      state.creatorMissing = true;
      const response = await detail();
      expect(response.status).toBe(404);
      expect(await response.text()).not.toContain("paid secret body");
      expect(state.creatorLookups).toBe(1);
    }
  );

  it.each(["missing", "blocked"])(
    "fails a later private page if eligibility is %s",
    async (condition) => {
      state.user = { id: "creator", email: "creator@example.com" };
      state.creatorMissing = condition === "missing";
      state.blocked = condition === "blocked";
      await expect(
        listCreatorPosts("creator", "JP", {
          cursor: { created: "2026-01-01T01:00:00Z", id: "11111111-1111-4111-8111-111111111111" },
        })
      ).rejects.toMatchObject({ status: 403, code: "LIBRARY_UNAVAILABLE" });
    }
  );
  it("requires public eligibility for owner listings as before with a known country", async () => {
    state.user = { id: "creator", email: "creator@example.com" };
    state.creatorMissing = true;
    expect(await listCreatorPosts("creator", "US")).toEqual([]);
    expect(await listCreatorPosts("creator", null)).toEqual([]);
  });
});

describe("unknown visibility is never normalized to public access", () => {
  it.each([undefined, null, "", "unknown-tier"])(
    "creator listing keeps visibility %s locked for a non-owner",
    async (visibility) => {
      state.rows = [{ ...paidPost(), visibility }];
      state.subscriptions.set("creator", true);
      state.purchases.set("paid", true);
      const posts = await listCreatorPosts("creator", null);
      expect(posts).toHaveLength(1);
      expectLocked(posts[0]);
      expect(posts[0].visibility).not.toBe("free");
    }
  );

  it.each([undefined, null, "", "unknown-tier"])(
    "feed keeps visibility %s locked and does not label it free",
    async (visibility) => {
      state.rows = [{ ...paidPost(), visibility }];
      state.subscriptions.set("creator", true);
      state.purchases.set("paid", true);
      const posts = await listFeed(20, 0, null);
      expect(posts).toHaveLength(1);
      expectLocked(posts[0]);
      expect(posts[0].visibility).not.toBe("free");
    }
  );
});

describe("live viewer gates protect server body projections", () => {
  it.each(["banned", "missing", "source failure", "admin throws"])(
    "closes %s for Feed and Creator listings",
    async (scenario) => {
      if (scenario === "banned") state.viewerBanned = true;
      if (scenario === "missing") state.viewerMissing = true;
      if (scenario === "source failure") state.viewerError = true;
      if (scenario === "admin throws") state.adminThrows = true;
      for (const read of [() => listFeed(20, 0, null), () => listCreatorPosts("creator", null)]) {
        await expect(read()).rejects.toMatchObject({
          status: scenario === "banned" || scenario === "missing" ? 404 : 503,
        });
      }
    }
  );
});

describe("list outages remain distinguishable from empty content", () => {
  it.each(["query error", "exception"])("returns typed 503 for %s", async (scenario) => {
    state.postError = scenario === "query error";
    state.postThrows = scenario === "exception";
    for (const read of [() => listFeed(20, 0, null), () => listCreatorPosts("creator", null)]) {
      await expect(read()).rejects.toMatchObject({ status: 503, code: "POSTS_UNAVAILABLE" });
    }
  });
});

describe("owner paid read uses current trusted KYC", () => {
  it.each(["ppv", "subscribers"])(
    "locks owner %s body and media on all projections after KYC loss",
    async (visibility) => {
      state.user = { id: "creator", email: "creator@example.com" };
      state.viewerAgeVerified = false;
      state.rows = [paidPost(visibility)];
      // Self-entitlement must not bypass the owner branch.
      state.purchases.set("paid", true);
      state.subscriptions.set("creator", true);
      expect((await getPostAccessMap([paidPost(visibility)], "creator")).get("paid")).toBe(false);
      for (const post of [
        (await listCreatorPosts("creator", null))[0],
        (await listFeed(20, 0, null))[0],
        await getPost("paid"),
      ])
        expectLocked(post);
      const response = await GET(new NextRequest("https://app.test/api/posts/paid"), {
        params: Promise.resolve({ id: "paid" }),
      });
      const body = await response.json();
      expect(response.status).toBe(200);
      expect(body.canView).toBe(false);
      expectLocked(body.post);
      state.viewerAgeVerified = true;
      for (const restored of [
        (await listCreatorPosts("creator", null))[0],
        (await listFeed(20, 0, null))[0],
        await getPost("paid"),
      ]) {
        expect(restored?.is_locked).toBe(false);
        expect(restored?.content).toBe("paid secret body");
      }
      const restored = await (
        await GET(new NextRequest("https://app.test/api/posts/paid"), {
          params: Promise.resolve({ id: "paid" }),
        })
      ).json();
      expect(restored.canView).toBe(true);
      expect(restored.post.is_locked).toBe(false);
    }
  );
  it.each([false, true])(
    "preserves free owner and entitled buyer reads with viewer age_verified=%s",
    async (verified) => {
      state.viewerAgeVerified = verified;
      state.user = { id: "creator", email: "creator@example.com" };
      state.rows = [paidPost("free")];
      expect((await getPost("paid"))?.content).toBe("paid secret body");
      expect((await listCreatorPosts("creator", null))[0].is_locked).toBe(false);
      state.user = { id: "fan", email: "fan@example.com" };
      state.rows = [paidPost()];
      state.purchases.set("paid", true);
      const body = await (
        await GET(new NextRequest("https://app.test/api/posts/paid"), {
          params: Promise.resolve({ id: "paid" }),
        })
      ).json();
      expect(body.canView).toBe(true);
      expect(body.post.content).toBe("paid secret body");
    }
  );
  it.each(["missing", "error"])(
    "standalone owner access helper closes live profile %s",
    async (scenario) => {
      state.user = { id: "creator", email: "creator@example.com" };
      state.viewerMissing = scenario === "missing";
      state.viewerError = scenario === "error";
      await expect(getPostAccessMap([paidPost()], "creator")).rejects.toMatchObject({
        status: scenario === "missing" ? 404 : 503,
      });
    }
  );
});

describe("ordinary creator archive", () => {
  const detail = () =>
    GET(new NextRequest("https://app.test/api/posts/paid"), {
      params: Promise.resolve({ id: "paid" }),
    });

  it.each(["free", "subscribers", "ppv"])(
    "does not expose a %s preview to a non-buyer",
    async (visibility) => {
      state.rows = [{ ...paidPost(visibility), archived_at: "2026-12-21T00:00:00Z" }];
      state.subscriptions.set("creator", true);
      const response = await detail();
      expect(response.status).toBe(404);
      expect(await response.text()).not.toContain("paid secret body");
    }
  );

  it("keeps an approved purchase readable until refund or moderation", async () => {
    const archived = { ...paidPost(), archived_at: "2026-12-21T00:00:00Z" };
    state.rows = [archived];
    state.purchases.set("paid", true);
    const response = await detail();
    expect(response.status).toBe(200);
    const { post, canInteract } = await response.json();
    expect(canInteract).toBe(false);
    expect(post.content).toBe("paid secret body");
    expect(post).not.toHaveProperty("archived_at");
    state.rows = [{ ...archived, review_status: "rejected" }];
    expect((await detail()).status).toBe(404);
    state.rows = [archived];
    state.purchases.clear();
    expect((await detail()).status).toBe(404);
  });
});

describe("owner library archive projection", () => {
  const version = "ac920f08-5eac-4fb8-9741-f60b4cbec3ec";
  const archived_at = "2026-12-21T00:00:00Z";
  const library = () => listCreatorPosts("creator", null, { cursor: null });
  beforeEach(() => {
    state.user = { id: "creator", email: "creator@example.test" };
    state.rows = [{ ...paidPost(), archive_version: version, archived_at }];
  });
  it("refuses deletion of archived content before attempting a mutation", async () => {
    state.update.mockClear();
    expect(await deletePost("paid")).toBe(false);
    expect(state.update).not.toHaveBeenCalled();
  });
  it.each([
    ["GF404", 404],
    ["GF409", 409],
  ] as const)("propagates the edit lock %s", async (code, status) => {
    state.rpc.mockResolvedValueOnce({ error: { code } });
    await expect(updatePost("paid", { title: "edited" })).rejects.toMatchObject({ status });
    expect(state.rpc).toHaveBeenCalledWith(
      "commit_media_post",
      expect.objectContaining({ p_owner: "creator", p_post: "paid" })
    );
  });
  it("only projects the archive version on the private paged library", async () => {
    expect((await library())[0]).toMatchObject({ archive_version: version, archived_at });
    expect(state.filters).not.toContainEqual(["archived_at", null]);
    expect(await listCreatorPosts("creator", null)).toEqual([]);
    expect(state.filters).toContainEqual(["archived_at", null]);
    state.rows = [{ ...paidPost(), archive_version: version, archived_at: null }];
    const [publicPost] = await listCreatorPosts("creator", null);
    expect(publicPost).not.toHaveProperty("archive_version");
    expect(publicPost).not.toHaveProperty("archived_at");
  });
  it("does not allow another viewer to request the owner's archived rows", async () => {
    state.user = { id: "fan", email: "fan@example.test" };
    await expect(library()).rejects.toMatchObject({ status: 403 });
    expect(await listCreatorPosts("creator", null)).toEqual([]);
  });
  it.each(["pending", "rejected", "unknown"])(
    "omits controls on %s rows",
    async (review_status) => {
      state.rows[0].review_status = review_status;
      expect((await library())[0]).not.toHaveProperty("archive_version");
    }
  );
  it("keeps free transitions available while withholding PPV without KYC and subscriptions", async () => {
    state.viewerAgeVerified = false;
    state.rows = ["free", "ppv", "subscribers"].map((visibility) => ({
      ...paidPost(visibility),
      id: visibility,
      archive_version: version,
      archived_at: null,
    }));
    const posts = await library();
    expect(posts.map((post) => post.archive_version)).toEqual([version, undefined, undefined]);
  });
});
