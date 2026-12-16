import { expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const db = vi.hoisted(() => vi.fn());
vi.mock("@/lib/authz", () => ({ requireCreator: async () => ({ user: { id: "B" } }) }));
vi.mock("@/lib/supabase-route", () => ({ getSupabaseRouteHandlerClient: db }));
import { POST } from "@/app/api/creator/links/route";
import { PUT } from "@/app/api/creator/tags/route";
it.each([
  ["POST", POST],
  ["PUT", PUT],
] as const)("rejects a stale Creator %s before DB access", async (method, handler) => {
  const res = await handler(
    new NextRequest("https://example.invalid/api/creator", {
      method,
      headers: { "X-Expected-User-Id": "A" },
      body: "{}",
    })
  );
  expect(res.status).toBe(409);
  expect(db).not.toHaveBeenCalled();
});
