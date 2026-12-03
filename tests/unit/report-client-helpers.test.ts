import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase-browser", () => ({ getSupabaseBrowserClient: vi.fn(() => ({})) }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: vi.fn() }));

import { resolveReport } from "@/lib/reports";

const reportId = "00000000-0000-4000-8000-000000000001";

afterEach(() => vi.unstubAllGlobals());

describe("resolveReport response contract", () => {
  it.each([
    [200, true, true],
    [201, true, false],
    [202, true, false],
    [503, true, false],
    [200, false, false],
  ])("status %s / success %s yields %s", async (status, success, expected) => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ success }), { status }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await resolveReport(reportId, "no_violation", "reviewed")).toBe(expected);
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/reports", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reportId, action: "no_violation", notes: "reviewed" }),
    });
  });

  it("rejects invalid JSON in a 200 response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("invalid json", { status: 200 }))
    );
    expect(await resolveReport(reportId, "delete")).toBe(false);
  });

  it("returns false on a network failure", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    expect(await resolveReport(reportId, "ban")).toBe(false);
  });
});
