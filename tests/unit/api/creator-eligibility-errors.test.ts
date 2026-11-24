import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listFeed: vi.fn(),
  listCreatorPosts: vi.fn(),
  mockPosts: vi.fn(),
}));
vi.mock("@/lib/posts", () => ({
  listFeed: mocks.listFeed,
  listCreatorPosts: mocks.listCreatorPosts,
  CreatorEligibilityLookupError: class extends Error {},
}));
vi.mock("@/lib/auth-server", () => ({ getCurrentUser: async () => ({ id: "creator" }) }));
vi.mock("@/lib/route-handler", () => ({
  withAuth:
    (handler: (request: NextRequest, context: unknown) => unknown) => (request: NextRequest) =>
      handler(request, { user: { id: "creator" } }),
  serverError: (message: string) => NextResponse.json({ error: message }, { status: 500 }),
}));
vi.mock("@/lib/paywall", () => ({
  canViewPost: vi.fn(),
  batchCheckSubscriptions: async () => new Map(),
  batchCheckPurchases: async () => new Map(),
}));
vi.mock("@/lib/mock-data", () => ({
  shouldUseMockData: () => true,
  getMockPostsWithCreators: mocks.mockPosts,
}));

import { CreatorEligibilityLookupError } from "@/lib/posts";
import { GET as feed } from "@/app/api/feed/route";
import { GET as ownPosts } from "@/app/api/posts/creator/route";
import { GET as creatorPosts } from "@/app/api/creator/[id]/posts/route";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.listFeed.mockResolvedValue([]);
  mocks.listCreatorPosts.mockResolvedValue([]);
  mocks.mockPosts.mockReturnValue([]);
});

describe("creator eligibility API outages", () => {
  const endpoints = [
    [
      "feed",
      () => feed(new NextRequest("http://localhost/api/feed"), { params: Promise.resolve({}) }),
    ],
    ["creator library", () => ownPosts()],
    [
      "creator public posts",
      () =>
        creatorPosts(new NextRequest("http://localhost/api/creator/creator/posts"), {
          params: Promise.resolve({ id: "creator" }),
        }),
    ],
  ] as const;

  it.each(endpoints)(
    "%s reports 503 with generic text and no success payload",
    async (_name, invoke) => {
      mocks.listFeed.mockRejectedValue(
        new CreatorEligibilityLookupError("internal database details")
      );
      mocks.listCreatorPosts.mockRejectedValue(
        new CreatorEligibilityLookupError("internal database details")
      );
      const response = await invoke();
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({
        success: false,
        error: "Service temporarily unavailable",
      });
      expect(mocks.mockPosts).not.toHaveBeenCalled();
    }
  );

  it.each(endpoints)("%s preserves a successful empty result", async (_name, invoke) => {
    const response = await invoke();
    expect(response.status).toBe(200);
    expect((await response.json()).posts).toEqual([]);
  });

  it.each(endpoints)(
    "%s keeps the existing status for unrelated exceptions",
    async (_name, invoke) => {
      mocks.listFeed.mockRejectedValue(new Error("unrelated"));
      mocks.listCreatorPosts.mockRejectedValue(new Error("unrelated"));
      expect((await invoke()).status).toBe(500);
    }
  );
});
