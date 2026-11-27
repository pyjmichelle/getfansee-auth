import { beforeEach, describe, expect, it, vi } from "vitest";

const queryBuilder = {
  select: vi.fn().mockReturnThis(),
  insert: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  is: vi.fn().mockReturnThis(),
  in: vi.fn().mockReturnThis(),
  order: vi.fn().mockResolvedValue({ data: [], error: null }),
  single: vi.fn(),
};

const mockSupabase = {
  rpc: vi.fn(async () => ({ data: "post-1", error: null })),
  from: vi.fn((table: string) =>
    table === "public_creator_profiles"
      ? {
          select: vi.fn().mockReturnThis(),
          in: vi.fn().mockResolvedValue({
            data: [{ id: "creator-1", blocked_countries: null }],
            error: null,
          }),
        }
      : queryBuilder
  ),
};

vi.mock("@/lib/supabase-server", () => ({
  getSupabaseServerClient: vi.fn(() => mockSupabase),
}));

// listCreatorPosts uses admin client to bypass RLS
vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdminClient: vi.fn(() => mockSupabase),
}));

vi.mock("@/lib/auth-server", () => ({
  getCurrentUser: vi.fn(() => Promise.resolve({ id: "creator-1", email: "creator@example.com" })),
}));

vi.mock("@/lib/media-server", () => ({
  requireMediaViewer: async () => ({
    user: { id: "creator-1" },
    profile: { role: "creator", is_banned: false, age_verified: true },
  }),
  getOwnerUpload: vi.fn(),
  verifyStoredUpload: vi.fn(),
}));
vi.mock("@/lib/profile-server", () => ({
  getProfile: vi.fn(() =>
    Promise.resolve({
      id: "creator-1",
      role: "creator",
      age_verified: true,
      display_name: "Creator",
    })
  ),
}));

// Mock paywall batch helpers to avoid needing a live Supabase connection
vi.mock("@/lib/paywall", () => ({
  batchCheckSubscriptions: vi.fn(() => Promise.resolve(new Map())),
  batchCheckPurchases: vi.fn(() => Promise.resolve(new Map())),
}));

// Mock geo-utils (network-free)
vi.mock("@/lib/geo-utils", () => ({
  getVisitorCountry: vi.fn(() => Promise.resolve(null)),
  isCountryBlocked: vi.fn(() => false),
}));

describe("posts.ts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("createPost 对 ppv 且价格为空返回失败", async () => {
    const { createPost } = await import("@/lib/posts");
    const result = await createPost({
      title: "ppv",
      content: "content",
      visibility: "ppv",
      price_cents: null,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toContain("price");
    }
  });

  it("createPost 对 free 返回成功", async () => {
    mockSupabase.rpc.mockResolvedValueOnce({ data: "post-1", error: null });
    const { createPost } = await import("@/lib/posts");
    const result = await createPost({
      title: "free",
      content: "content",
      visibility: "free",
    });
    expect(result).toEqual({ success: true, postId: "post-1" });
  });

  it("listCreatorPosts 返回数组", async () => {
    queryBuilder.order.mockResolvedValueOnce({
      data: [
        {
          id: "p1",
          creator_id: "creator-1",
          title: "Post 1",
          content: "c1",
          media_url: null,
          is_locked: false,
          visibility: "free",
          price_cents: 0,
          preview_enabled: false,
          watermark_enabled: true,
          created_at: new Date().toISOString(),
        },
      ],
      error: null,
    });
    const { listCreatorPosts } = await import("@/lib/posts");
    const posts = await listCreatorPosts("creator-1", null);
    expect(posts).toHaveLength(1);
    expect(posts[0].id).toBe("p1");
  });
  it("rejects completion metadata mismatch before create or append can bind", async () => {
    const { getOwnerUpload, verifyStoredUpload } = await import("@/lib/media-server");
    const { createPost, updatePost } = await import("@/lib/posts");
    const id = "22222222-2222-4222-8222-222222222222";
    vi.mocked(getOwnerUpload).mockResolvedValue({
      id,
      owner_id: "creator-1",
      storage_bucket: "media",
      object_path: "private",
      file_name: "a.jpg",
      file_size: 5,
      mime_type: "image/jpeg",
      state: "ready",
      expires_at: new Date(Date.now() + 60000).toISOString(),
    });
    vi.mocked(verifyStoredUpload).mockRejectedValueOnce(
      new Error("Uploaded file metadata does not match")
    );
    vi.mocked(verifyStoredUpload).mockRejectedValueOnce(
      new Error("Uploaded file metadata does not match")
    );
    const mediaFiles = [
      {
        uploadId: id,
        url: `/api/media/uploads/${id}`,
        type: "image" as const,
        fileName: "a.jpg",
        fileSize: 5,
        mimeType: "image/jpeg",
      },
    ];
    const result = await createPost({ content: "content", visibility: "free", mediaFiles });
    expect(result.success).toBe(false);
    await expect(updatePost("post-1", { mediaFiles })).rejects.toThrow("metadata does not match");
    expect(mockSupabase.rpc).not.toHaveBeenCalled();
  });
});
