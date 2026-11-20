import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ user: true, read: vi.fn(), create: vi.fn() }));
vi.mock("@/lib/auth-server", () => ({
  getCurrentUser: async () => (mocks.user ? { id: "fan", email: "fan@example.test" } : null),
}));
vi.mock("@/lib/comments", () => ({ getPostComments: mocks.read, createComment: mocks.create }));
import { GET, POST } from "@/app/api/posts/[id]/comments/route";
const context = () => ({ params: Promise.resolve({ id: "mock-post" }) });
const request = (content: unknown = "Real comment") =>
  new NextRequest("http://localhost/api/posts/mock-post/comments", {
    method: "POST",
    body: JSON.stringify({ content }),
  });
describe("production comment APIs never fake persistence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user = true;
    mocks.read.mockRejectedValue(new Error("Unavailable"));
    mocks.create.mockRejectedValue(new Error("Post not found"));
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("NEXT_PUBLIC_TEST_MODE", "true");
  });
  afterEach(() => vi.unstubAllEnvs());
  it.each([
    ["production", "preview"],
    ["test", "production"],
    ["production", "production"],
  ])("%s/%s cannot return simulated read or create success", async (node, vercel) => {
    vi.stubEnv("NODE_ENV", node);
    vi.stubEnv("VERCEL_ENV", vercel);
    const read = await GET(
      new NextRequest("http://localhost/api/posts/mock-post/comments"),
      context()
    );
    expect(read.status).toBe(500);
    expect((await read.json()).success).toBe(false);
    expect(mocks.read).toHaveBeenCalledWith("mock-post", 50, 0);
    const create = await POST(request(), context());
    expect(create.status).toBe(404);
    expect((await create.json()).success).toBe(false);
    expect(mocks.create).toHaveBeenCalledWith("mock-post", "fan", "Real comment");
  });
  it.each([null, {}, "", " ", "x".repeat(1001)])(
    "validates payload before the fixture branch: %j",
    async (content) => {
      const r = await POST(request(content), context());
      expect(r.status).toBe(400);
      expect(mocks.create).not.toHaveBeenCalled();
    }
  );
  it("keeps explicit nonproduction fixtures without pretending they reached the DB", async () => {
    const r = await POST(request(), context());
    expect(r.status).toBe(200);
    expect((await r.json()).comment.id).toMatch(/^mock-comment-/);
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("requires auth before either production or fixture behavior", async () => {
    mocks.user = false;
    expect((await POST(request(), context())).status).toBe(401);
    expect((await GET(new NextRequest("http://localhost"), context())).status).toBe(401);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.read).not.toHaveBeenCalled();
  });
});
