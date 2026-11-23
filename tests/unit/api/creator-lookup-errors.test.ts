import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ lookup: vi.fn() }));
vi.mock("@/lib/creators", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/creators")>()),
  getCreator: mocks.lookup,
}));
vi.mock("@/lib/auth-server", () => ({ getCurrentUser: async () => null }));
import { GET } from "@/app/api/creator/[id]/route";
import { CreatorLookupError } from "@/lib/creators";
const request = () =>
  GET(new NextRequest("http://localhost/api/creator/creator"), {
    params: Promise.resolve({ id: "creator" }),
  });
describe("public creator lookup HTTP contract", () => {
  beforeEach(() => {
    mocks.lookup.mockReset();
  });
  it("returns actual public data without requiring a logged-in user", async () => {
    mocks.lookup.mockResolvedValue({
      id: "creator",
      display_name: "Actual row",
      subscription_price_cents: null,
    });
    const response = await request();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      creator: { id: "creator", display_name: "Actual row", subscription_price_cents: null },
    });
  });
  it("keeps missing or hidden creators as 404 without fallback", async () => {
    mocks.lookup.mockResolvedValue(null);
    const response = await request();
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Creator not found" });
  });
  it("reports unavailable projection as retryable 503 rather than missing data", async () => {
    mocks.lookup.mockRejectedValue(new CreatorLookupError());
    const response = await request();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Creator profile service is unavailable" });
  });
  it("does not disclose unexpected provider error details", async () => {
    mocks.lookup.mockRejectedValue(new Error("private provider credential/configuration"));
    const response = await request();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Internal server error" });
  });
});
