import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  ensureProfile: vi.fn(),
  getProfile: vi.fn(),
  listFeed: vi.fn(),
  canViewPost: vi.fn(),
}));
vi.mock("@/lib/auth-server", () => ({
  getCurrentUser: mocks.getCurrentUser,
  ensureProfile: mocks.ensureProfile,
}));
vi.mock("@/lib/profile-server", () => ({ getProfile: mocks.getProfile }));
vi.mock("@/lib/posts", () => ({ listFeed: mocks.listFeed }));
vi.mock("@/lib/paywall", () => ({ canViewPost: mocks.canViewPost }));
vi.mock("@/app/home/components/HomeFeedClient", () => ({ HomeFeedClient: () => null }));

import HomePage from "@/app/home/page";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getCurrentUser.mockResolvedValue({ id: "fan", email: "fan@example.com" });
  mocks.ensureProfile.mockResolvedValue(undefined);
  mocks.getProfile.mockResolvedValue({ id: "fan", role: "fan", display_name: "Fan" });
  mocks.listFeed.mockResolvedValue([]);
  mocks.canViewPost.mockResolvedValue(false);
  vi.stubEnv("E2E", "");
  vi.stubEnv("PLAYWRIGHT_TEST_MODE", "");
  vi.stubEnv("NEXT_PUBLIC_TEST_MODE", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("HomePage uses only the actual feed", () => {
  it.each([
    ["production", "production"],
    ["production", "preview"],
    ["development", "development"],
    ["test", "preview"],
  ])("does not fabricate posts for an empty feed in %s/%s", async (node, vercel) => {
    vi.stubEnv("NODE_ENV", node);
    vi.stubEnv("VERCEL_ENV", vercel);
    const view = await HomePage();
    expect(view.props.initialPosts).toEqual([]);
    expect(view.props.initialUnlockedStates.size).toBe(0);
    expect(mocks.canViewPost).not.toHaveBeenCalled();
    expect(mocks.listFeed).toHaveBeenCalledWith(20);
  });

  it("does not turn a failed feed lookup into fabricated content", async () => {
    mocks.listFeed.mockRejectedValue(new Error("database unavailable"));
    const view = await HomePage();
    expect(view.props.initialPosts).toEqual([]);
    expect(view.props.initialUnlockedStates.size).toBe(0);
  });

  it("passes real free and locked posts through without adding fixtures", async () => {
    const posts = [
      { id: "free", creator_id: "creator", visibility: "free", content: "Real free content" },
      { id: "paid", creator_id: "creator", visibility: "ppv", content: "", is_locked: true },
    ];
    mocks.listFeed.mockResolvedValue(posts);
    const view = await HomePage();
    expect(view.props.initialPosts).toEqual(posts);
    expect(view.props.initialUnlockedStates.get("free")).toBe(true);
    expect(view.props.initialUnlockedStates.get("paid")).toBe(false);
    expect(mocks.canViewPost).toHaveBeenCalledExactlyOnceWith("paid", "creator");
  });
});
