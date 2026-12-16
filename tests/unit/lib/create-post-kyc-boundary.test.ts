import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  user: { id: "creator" } as { id: string } | null,
  profile: { role: "creator", age_verified: false, is_banned: false } as {
    role: string;
    age_verified: boolean;
    is_banned: boolean;
  } | null,
  rpc: vi.fn(),
}));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdminClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/auth-server", () => ({ getCurrentUser: async () => mocks.user }));
vi.mock("@/lib/media-server", () => ({
  requireMediaViewer: async () => {
    if (
      !mocks.user ||
      !mocks.profile ||
      mocks.profile.role !== "creator" ||
      mocks.profile.is_banned
    )
      throw new Error("Creator unavailable");
    return { user: mocks.user, profile: mocks.profile };
  },
  getOwnerUpload: vi.fn(),
  verifyStoredUpload: vi.fn(),
}));
vi.mock("@/lib/geo-utils", () => ({ getVisitorCountry: vi.fn(), isCountryBlocked: vi.fn() }));
vi.mock("@/lib/paywall", () => ({
  batchCheckSubscriptions: vi.fn(),
  batchCheckPurchases: vi.fn(),
}));
import { createPost } from "@/lib/posts";
const paidPost = { content: "test", visibility: "ppv" as const, price_cents: 100 };
describe("createPost live KYC boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user = { id: "creator" };
    mocks.profile = { role: "creator", age_verified: false, is_banned: false };
    mocks.rpc.mockResolvedValue({ data: "new-post", error: null });
  });
  afterEach(() => vi.unstubAllEnvs());
  it.each([
    ["production", "preview", "1", ""],
    ["production", "production", "1", "true"],
    ["test", "production", "1", ""],
    ["test", "preview", "1", "true"],
    ["development", "preview", "", "true"],
    ["test", "preview", "", ""],
  ])(
    "neither production nor test flags bypass paid KYC (%s/%s/%s/%s)",
    async (node, vercel, e2e, playwright) => {
      vi.stubEnv("NODE_ENV", node);
      vi.stubEnv("VERCEL_ENV", vercel);
      vi.stubEnv("E2E", e2e);
      vi.stubEnv("PLAYWRIGHT_TEST_MODE", playwright);
      for (const visibility of ["ppv", "subscribers"] as const)
        expect(await createPost({ ...paidPost, visibility })).toEqual({
          success: false,
          error: "KYC verification required for paid content",
        });
      expect(mocks.rpc).not.toHaveBeenCalled();
    }
  );
  it("permits verified creator paid content", async () => {
    mocks.profile!.age_verified = true;
    expect(await createPost(paidPost)).toEqual({ success: true, postId: "new-post" });
  });
  it("preserves free creation without paid KYC", async () => {
    expect(await createPost({ content: "free", visibility: "free" })).toEqual({
      success: true,
      postId: "new-post",
    });
  });
  it.each(["unauthenticated", "fan", "missing", "banned"])(
    "fails closed for %s",
    async (scenario) => {
      if (scenario === "unauthenticated") mocks.user = null;
      if (scenario === "fan") mocks.profile!.role = "fan";
      if (scenario === "missing") mocks.profile = null;
      if (scenario === "banned") mocks.profile!.is_banned = true;
      expect((await createPost(paidPost)).success).toBe(false);
      expect(mocks.rpc).not.toHaveBeenCalled();
    }
  );
  it("reports failed atomic commit as failure", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "attachment write failed" } });
    expect((await createPost({ content: "free", visibility: "free" })).success).toBe(false);
  });
});

describe("submission replay", () => {
  const input = {
    content: "test",
    visibility: "free" as const,
    requestId: "dab07771-1111-4111-8111-111111111111",
    expectedOwner: "creator",
  };
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user = { id: "creator" };
    mocks.profile = { role: "creator", age_verified: false, is_banned: false };
    mocks.rpc.mockResolvedValue({ data: "saved", error: null });
  });
  it("binds key to the authenticated owner", async () => {
    expect(await createPost(input)).toEqual({ success: true, postId: "saved" });
    expect(mocks.rpc).toHaveBeenCalledWith(
      "create_post_once",
      expect.objectContaining({
        p_owner: "creator",
        p_request: input.requestId,
        p_lookup_only: false,
      })
    );
  });
  it("does not write when an upload cannot be validated", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    expect(
      (await createPost({ ...input, mediaFiles: [{ uploadId: "missing" } as never] })).success
    ).toBe(false);
    expect(mocks.rpc).toHaveBeenCalledWith(
      "create_post_once",
      expect.objectContaining({ p_lookup_only: true })
    );
  });
  it("stops a switched account before the write", async () => {
    expect((await createPost({ ...input, expectedOwner: "other" })).success).toBe(false);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
