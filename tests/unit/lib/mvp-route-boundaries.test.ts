import { expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import VerifyPage from "@/app/auth/verify/page";
import ReportPage from "@/app/report/page";
import { POST } from "@/app/api/support/route";

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  insert: vi.fn().mockResolvedValue({ error: null }),
  notify: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/auth-server", () => ({ getCurrentUser: mocks.user }));
vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdminClient: () => ({ from: () => ({ insert: mocks.insert }) }),
}));
vi.mock("@/lib/email", () => ({ sendSupportTicketNotification: mocks.notify }));
vi.mock("@/app/auth/verify/VerifyPageClient", () => ({ default: () => null }));
vi.mock("@/app/report/ReportPageClient", () => ({ default: () => null }));

it("reads callback parameters from the Next async page contract", async () => {
  const page = await VerifyPage({
    searchParams: Promise.resolve({ code: "example", token: ["ambiguous", "duplicate"] }),
  });
  expect(page.props.query).toMatchObject({ code: "example", token: undefined });
});
it.each([
  ["creator", "user"],
  ["post", "post"],
  ["comment", "comment"],
])("preserves report target %s", async (type, expected) => {
  const page = await ReportPage({ searchParams: Promise.resolve({ type, id: "target" }) });
  expect(page.props).toMatchObject({ initialType: expected, initialId: "target" });
});
it.each(["session-owner", null])(
  "uses the server identity for a support ticket (%s)",
  async (id) => {
    mocks.user.mockResolvedValueOnce(id ? { id } : null);
    const response = await POST(
      new Request("http://localhost/api/support", {
        method: "POST",
        body: JSON.stringify({
          userId: "untrusted",
          email: "tester@example.invalid",
          reason: "technical",
          subject: "Support",
          message: "Example support request",
        }),
      }) as NextRequest
    );
    expect(response.status).toBe(200);
    expect(mocks.insert.mock.lastCall?.[0].user_id ?? null).toBe(id);
    expect(mocks.notify.mock.lastCall?.[0].userId).toBe(id);
  }
);
