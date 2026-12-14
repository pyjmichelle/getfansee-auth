import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { KYC_STATUS } from "@/lib/kyc/kyc-status";

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  client: vi.fn(),
  profile: vi.fn(),
  verification: vi.fn(),
  eq: vi.fn(),
  write: vi.fn(),
}));
vi.mock("@/lib/auth-server", () => ({ getCurrentUser: mocks.user }));
vi.mock("@/lib/supabase-server", () => ({ getSupabaseServerClient: mocks.client }));
import { POST } from "@/app/api/creator/create/route";

const actor = "current-user";
async function check(expected?: string) {
  const response = await POST(
    new Request("https://example.test/api/creator/create", {
      method: "POST",
      headers: expected === undefined ? {} : { "X-Expected-User-Id": expected },
      body: JSON.stringify({ user_id: "other", role: "creator", status: "approved" }),
    })
  );
  expect(response.headers.get("cache-control")).toContain("no-store");
  return { status: response.status, body: await response.json() };
}

describe("read-only Creator admission", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.user.mockResolvedValue({ id: actor });
    mocks.profile.mockResolvedValue({ data: { id: actor, role: "fan" } });
    mocks.verification.mockResolvedValue({ data: { status: "approved" } });
    mocks.client.mockResolvedValue({
      rpc: mocks.write,
      from(table: string) {
        const maybeSingle = table === "profiles" ? mocks.profile : mocks.verification;
        return {
          update: mocks.write,
          insert: mocks.write,
          upsert: mocks.write,
          delete: mocks.write,
          select: () => ({
            eq(key: string, id: string) {
              mocks.eq(table, key, id);
              return { maybeSingle };
            },
          }),
        };
      },
    });
  });
  afterEach(() => {
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it("requires a session", async () => {
    mocks.user.mockResolvedValue(null);
    expect((await check()).status).toBe(401);
    expect(mocks.client).not.toHaveBeenCalled();
  });
  it("rejects a stale account before reading", async () => {
    expect(await check("other")).toEqual({ status: 409, body: { error: "ACCOUNT_CHANGED" } });
    expect(mocks.client).not.toHaveBeenCalled();
  });
  it("preserves existing Creators without requiring another identity check", async () => {
    mocks.profile.mockResolvedValue({ data: { id: actor, role: "creator" } });
    expect(await check()).toEqual({ status: 200, body: { success: true, alreadyCreator: true } });
    expect(mocks.verification).not.toHaveBeenCalled();
  });
  it("does not convert admins", async () => {
    mocks.profile.mockResolvedValue({ data: { id: actor, role: "admin" } });
    expect((await check()).status).toBe(403);
    expect(mocks.verification).not.toHaveBeenCalled();
  });
  it("keeps verified Fans unchanged on repeated requests", async () => {
    for (const expected of [actor, undefined]) {
      expect(await check(expected)).toMatchObject({
        status: 409,
        body: { error: "CREATOR_APPROVAL_UNAVAILABLE" },
      });
    }
    expect(mocks.eq.mock.calls).toEqual(
      Array(2)
        .fill([
          ["profiles", "id", actor],
          ["creator_verifications", "user_id", actor],
        ])
        .flat()
    );
  });
  it.each(Object.values(KYC_STATUS).filter((status) => status !== "approved"))(
    "denies %s",
    async (status) => {
      mocks.verification.mockResolvedValue({ data: { status } });
      expect(await check()).toEqual({
        status: 403,
        body: { error: "KYC_REQUIRED", kycStatus: status },
      });
    }
  );
  it.each([
    [null, "not_started"],
    [{ status: "pending" }, "submitted"],
    [{ status: "rejected" }, "declined"],
    [{ status: "unknown" }, "error"],
    [{ status: null }, "error"],
  ] as const)("normalizes %j", async (data, kycStatus) => {
    mocks.verification.mockResolvedValue({ data });
    expect(await check()).toEqual({ status: 403, body: { error: "KYC_REQUIRED", kycStatus } });
  });
  it.each([
    { data: null },
    { data: { id: "other", role: "creator" } },
    { data: { id: actor, role: "creator" }, error: { message: "private" } },
  ])("fails closed on invalid profile %j", async (result) => {
    mocks.profile.mockResolvedValue(result);
    expect(await check()).toEqual({ status: 503, body: { error: "CREATOR_STATUS_UNAVAILABLE" } });
    expect(mocks.verification).not.toHaveBeenCalled();
  });
  it("does not trust data returned with errors or leak exceptions", async () => {
    mocks.verification
      .mockResolvedValueOnce({ data: { status: "approved" }, error: { message: "private" } })
      .mockRejectedValueOnce(new Error("private"));
    for (let i = 0; i < 2; i++)
      expect(await check()).toEqual({ status: 503, body: { error: "CREATOR_STATUS_UNAVAILABLE" } });
  });
});
