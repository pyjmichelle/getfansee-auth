import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const query = {
    insert: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    single: vi.fn(),
  };
  return { query, from: vi.fn(() => query), getCurrentUser: vi.fn(), getProfile: vi.fn() };
});
vi.mock("@/lib/supabase-server", () => ({
  getSupabaseServerClient: vi.fn(() => ({ from: mocks.from })),
}));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdminClient: vi.fn() }));
vi.mock("@/lib/auth-server", () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock("@/lib/profile-server", () => ({ getProfile: mocks.getProfile }));
vi.mock("@/lib/geo-utils", () => ({ getVisitorCountry: vi.fn(), isCountryBlocked: vi.fn() }));
vi.mock("@/lib/paywall", () => ({
  batchCheckSubscriptions: vi.fn(),
  batchCheckPurchases: vi.fn(),
}));
import { createPost } from "@/lib/posts";

const paidPost = { content: "test", visibility: "ppv" as const, price_cents: 100 };

describe("createPost production KYC boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("E2E", "");
    vi.stubEnv("PLAYWRIGHT_TEST_MODE", "");
    mocks.getCurrentUser.mockResolvedValue({ id: "creator" });
    mocks.getProfile.mockResolvedValue({ role: "creator", age_verified: false });
    mocks.query.single.mockResolvedValue({ data: { id: "new-post" }, error: null });
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ["production", "preview", "1", ""],
    ["production", "preview", "", "true"],
    ["production", "production", "1", "true"],
    ["test", "production", "1", ""],
    ["development", "production", "", "true"],
  ])("production wins over flags (%s/%s/%s/%s)", async (node, vercel, e2e, playwright) => {
    vi.stubEnv("NODE_ENV", node);
    vi.stubEnv("VERCEL_ENV", vercel);
    vi.stubEnv("E2E", e2e);
    vi.stubEnv("PLAYWRIGHT_TEST_MODE", playwright);
    for (const visibility of ["ppv", "subscribers"] as const) {
      expect(await createPost({ ...paidPost, visibility })).toEqual({
        success: false,
        error: "KYC verification required for paid content",
      });
    }
    expect(mocks.query.insert).not.toHaveBeenCalled();
  });

  it.each([
    ["1", ""],
    ["", "true"],
    ["1", "true"],
  ])("retains explicit nonproduction test bypass (%s/%s)", async (e2e, playwright) => {
    vi.stubEnv("E2E", e2e);
    vi.stubEnv("PLAYWRIGHT_TEST_MODE", playwright);
    expect(await createPost(paidPost)).toEqual({ success: true, postId: "new-post" });
    expect(mocks.query.insert).toHaveBeenCalledOnce();
  });

  it.each([
    ["", ""],
    ["true", "1"],
    ["0", "false"],
  ])("does not bypass without exact test flags (%s/%s)", async (e2e, playwright) => {
    vi.stubEnv("E2E", e2e);
    vi.stubEnv("PLAYWRIGHT_TEST_MODE", playwright);
    expect((await createPost(paidPost)).success).toBe(false);
    expect(mocks.query.insert).not.toHaveBeenCalled();
  });

  it("permits verified creator paid content in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    mocks.getProfile.mockResolvedValue({ role: "creator", age_verified: true });
    expect(await createPost(paidPost)).toEqual({ success: true, postId: "new-post" });
  });

  it("permits free content without age verification", async () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(await createPost({ content: "free", visibility: "free" })).toEqual({
      success: true,
      postId: "new-post",
    });
  });

  it("does not bypass authentication", async () => {
    vi.stubEnv("E2E", "1");
    mocks.getCurrentUser.mockResolvedValue(null);
    expect((await createPost(paidPost)).success).toBe(false);
    expect(mocks.query.insert).not.toHaveBeenCalled();
  });

  it("does not bypass creator role", async () => {
    vi.stubEnv("PLAYWRIGHT_TEST_MODE", "true");
    mocks.getProfile.mockResolvedValue({ role: "fan", age_verified: true });
    expect((await createPost(paidPost)).success).toBe(false);
    expect(mocks.query.insert).not.toHaveBeenCalled();
  });

  it("fails closed for missing profile", async () => {
    mocks.getProfile.mockResolvedValue(null);
    expect((await createPost(paidPost)).success).toBe(false);
    expect(mocks.query.insert).not.toHaveBeenCalled();
  });
});
