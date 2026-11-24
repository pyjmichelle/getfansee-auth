import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const s = vi.hoisted(() => ({
  user: true,
  data: [] as unknown,
  error: false,
  thrown: false,
  filters: [] as unknown[],
}));
vi.mock("@/lib/auth-server", () => ({
  getCurrentUser: async () => (s.user ? { id: "viewer" } : null),
}));
vi.mock("@/lib/supabase-server", () => ({
  createClient: async () => {
    if (s.thrown) throw new Error("private provider details");
    const q = {
      select: () => q,
      order: () => q,
      eq: (key: string, value: unknown) => {
        s.filters.push([key, value]);
        return q;
      },
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: s.data, error: s.error ? { message: "unavailable" } : null }).then(
          resolve
        ),
    };
    return { from: () => q };
  },
}));
import { GET } from "@/app/api/tags/route";
const request = (query = "") => GET(new NextRequest(`http://localhost/api/tags${query}`));
describe("tag discovery uses authoritative results", () => {
  beforeEach(() => {
    s.user = true;
    s.data = [];
    s.error = false;
    s.thrown = false;
    s.filters = [];
    vi.stubEnv("NEXT_PUBLIC_USE_MOCK_DATA", "true");
    vi.stubEnv("NODE_ENV", "production");
  });
  afterEach(() => vi.unstubAllEnvs());
  it("returns real empty results even with retained mock flags", async () => {
    const r = await request();
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ success: true, tags: [] });
  });
  it("reports query failures instead of a successful demo catalogue", async () => {
    s.error = true;
    const r = await request();
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ success: false, error: "Failed to fetch tags" });
  });
  it("preserves actual tag fields and category filtering", async () => {
    s.data = [{ id: 1, name: "Art", category: "creator" }];
    const r = await request("?category=creator");
    expect(r.status).toBe(200);
    expect((await r.json()).tags).toEqual(s.data);
    expect(s.filters).toEqual([["category", "creator"]]);
  });
  it("rejects malformed success payloads instead of inventing an empty catalogue", async () => {
    s.data = null;
    expect((await request()).status).toBe(503);
  });
  it("requires authentication and never exposes provider errors", async () => {
    s.user = false;
    expect((await request()).status).toBe(401);
    s.user = true;
    s.thrown = true;
    const r = await request();
    expect(r.status).toBe(500);
    expect(await r.json()).toEqual({ success: false, error: "Internal server error" });
  });
});
