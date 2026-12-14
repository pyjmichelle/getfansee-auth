import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ viewer: "creator", rows: [] as Record<string, unknown>[] }));

vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdminClient: () => ({
    from: (table: string) => {
      if (table === "public_creator_profiles") {
        return {
          select: () => ({
            in: async () => ({ data: [{ id: "creator", blocked_countries: null }], error: null }),
          }),
        };
      }
      const query = {
        select: () => query,
        eq: () => query,
        is: () => query,
        order: async () => ({ data: state.rows, error: null }),
      };
      return query;
    },
  }),
}));
vi.mock("@/lib/auth-server", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/geo-utils", () => ({
  getVisitorCountry: async () => null,
  isCountryBlocked: () => false,
}));
vi.mock("@/lib/paywall", () => ({
  batchCheckSubscriptions: async () => new Map(),
  batchCheckPurchases: async () => new Map(),
}));
vi.mock("@/lib/media-server", () => ({
  requireMediaViewer: async () => ({
    user: { id: state.viewer },
    profile: { role: "creator", is_banned: false, age_verified: true },
  }),
  getOwnerUpload: vi.fn(),
  verifyStoredUpload: vi.fn(),
}));
vi.mock("@/lib/post-media", () => ({ getPostsMedia: async () => new Map() }));

import { listCreatorPosts } from "@/lib/posts";

beforeEach(() => {
  state.viewer = "creator";
  state.rows = [];
});

describe("creator post numeric projection", () => {
  it.each([
    { label: "known zero", price: 0, likes: 0, expectedPrice: 0, expectedLikes: 0 },
    { label: "unknown null", price: null, likes: null, expectedPrice: null, expectedLikes: null },
    { label: "positive values", price: 125, likes: 7, expectedPrice: 125, expectedLikes: 7 },
    {
      label: "missing values",
      price: undefined,
      likes: undefined,
      expectedPrice: null,
      expectedLikes: null,
    },
  ])(
    "preserves $label through the creator list response",
    async ({ price, likes, expectedPrice, expectedLikes }) => {
      // Projection fixtures exercise upstream compatibility states, not DB write policy.
      state.rows = [
        {
          id: "post",
          creator_id: "creator",
          title: "Post",
          content: "Body",
          visibility: "free",
          is_locked: false,
          price_cents: price,
          likes_count: likes,
          preview_enabled: false,
          watermark_enabled: true,
          created_at: "2026-12-07T00:00:00Z",
        },
      ];
      const posts = await listCreatorPosts("creator", null);
      expect(posts).toHaveLength(1);
      expect(posts[0]).toMatchObject({
        id: "post",
        price_cents: expectedPrice,
        likes_count: expectedLikes,
      });
    }
  );
});

describe("creator review projection", () => {
  it.each(["pending", "approved", "rejected"])(
    "includes only the owner's %s status",
    async (status) => {
      state.rows = [
        {
          id: "post",
          creator_id: "creator",
          visibility: "free",
          review_status: status,
          rejection_reason: "internal",
        },
      ];
      const [post] = await listCreatorPosts("creator", null);
      expect(post.review_status).toBe(status);
      expect(post).not.toHaveProperty("rejection_reason");
    }
  );
  it("omits the owner field from fan lists", async () => {
    state.viewer = "fan";
    state.rows = [
      { id: "post", creator_id: "creator", visibility: "free", review_status: "approved" },
    ];
    expect((await listCreatorPosts("creator", null))[0]).not.toHaveProperty("review_status");
  });
});
