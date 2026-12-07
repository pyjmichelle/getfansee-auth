import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), provider: vi.fn(), auth: vi.fn() }));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdminClient: () => mocks }));
vi.mock("@/lib/kyc/didit-client", () => ({ createDiditSession: mocks.provider }));
vi.mock("@/lib/authz", () => ({ requireUser: mocks.auth }));
vi.mock("@/lib/env", () => ({ env: { NEXT_PUBLIC_APP_URL: "https://example.test" } }));
import { createOrResumeSession } from "@/lib/kyc/kyc-service";
import { POST } from "@/app/api/kyc/session/route";
const row = (data: unknown) => ({ data, error: null });
const session = {
  session_id: "s",
  verification_url: "https://provider.test/private",
  session_token: "secret",
};
const reserved = { outcome: "reserved", attempt_id: "attempt" };
let saved: unknown;
beforeEach(() => {
  vi.clearAllMocks();
  saved = row({ id: "attempt" });
  mocks.auth.mockResolvedValue({ user: { id: "u" }, profile: {} });
  mocks.provider.mockResolvedValue(session);
  mocks.rpc
    .mockResolvedValueOnce(row(reserved))
    .mockResolvedValueOnce(row({ outcome: "created", ...session }));
  mocks.from.mockImplementation(() => {
    const b: Record<string, unknown> = {};
    for (const key of ["update", "eq", "select"]) b[key] = vi.fn(() => b);
    b.single = vi.fn(async () => saved);
    return b;
  });
});

describe("durable KYC session orchestration", () => {
  it("persists the provider response before atomic finalization and keeps API token private", async () => {
    const response = await POST();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      sessionId: "s",
      verificationUrl: session.verification_url,
      isExisting: false,
    });
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual([
      "reserve_kyc_session_v1",
      "finalize_kyc_session_v1",
    ]);
    expect(mocks.provider.mock.invocationCallOrder[0]).toBeGreaterThan(
      mocks.rpc.mock.invocationCallOrder[0]
    );
    expect(mocks.from.mock.invocationCallOrder[0]).toBeGreaterThan(
      mocks.provider.mock.invocationCallOrder[0]
    );
    expect(mocks.rpc.mock.invocationCallOrder[1]).toBeGreaterThan(
      mocks.from.mock.invocationCallOrder[0]
    );
  });
  it.each(["uncertain", "legacy_orphan"])(
    "does not repeat external POST after %s",
    async (outcome) => {
      mocks.rpc.mockReset().mockResolvedValue(row({ outcome, attempt_id: "attempt" }));
      const response = await POST();
      expect(response.status).toBe(503);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(await response.text()).not.toContain("attempt");
      expect(mocks.provider).not.toHaveBeenCalled();
      expect(mocks.from).not.toHaveBeenCalled();
    }
  );
  it("retries retained response finalization without another provider POST", async () => {
    mocks.rpc
      .mockReset()
      .mockResolvedValueOnce(row({ outcome: "recover", attempt_id: "attempt" }))
      .mockResolvedValueOnce(row({ outcome: "created", ...session }));
    expect((await createOrResumeSession("u", "url")).isExisting).toBe(true);
    expect(mocks.provider).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it("resumes only the RPC's audited owner session", async () => {
    mocks.rpc.mockReset().mockResolvedValue(row({ outcome: "existing", ...session }));
    expect((await createOrResumeSession("u", "url")).isExisting).toBe(true);
    expect(mocks.provider).not.toHaveBeenCalled();
  });
  it.each([null, {}, { outcome: "reserved" }, { outcome: "unexpected" }])(
    "fails closed on malformed reservation %j",
    async (data) => {
      mocks.rpc.mockReset().mockResolvedValue(row(data));
      await expect(createOrResumeSession("u", "url")).rejects.toThrow();
      expect(mocks.provider).not.toHaveBeenCalled();
    }
  );
  it.each([null, {}, { session_id: "s" }, { session_id: "", verification_url: "url" }])(
    "rejects malformed provider response %j",
    async (data) => {
      mocks.provider.mockResolvedValue(data);
      await expect(createOrResumeSession("u", "url")).rejects.toThrow();
      expect(mocks.from).not.toHaveBeenCalled();
      expect(mocks.rpc).toHaveBeenCalledTimes(1);
    }
  );
  it("does not finalize when provider response persistence is uncertain", async () => {
    saved = { data: null, error: { message: "provider secret" } };
    expect((await POST()).status).toBe(503);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
  it("rejects zero-row response saves", async () => {
    saved = row(null);
    await expect(createOrResumeSession("u", "url")).rejects.toThrow();
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
  it("returns failure when transactional audit/finalization fails", async () => {
    mocks.rpc
      .mockReset()
      .mockResolvedValueOnce(row(reserved))
      .mockResolvedValueOnce({ data: null, error: { message: "audit secret" } });
    const response = await POST();
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("secret");
  });
  it("does not POST on failed reservation", async () => {
    mocks.rpc.mockReset().mockResolvedValue({ data: null, error: { message: "database failed" } });
    await expect(createOrResumeSession("u", "url")).rejects.toThrow();
    expect(mocks.provider).not.toHaveBeenCalled();
  });
  it.each([
    ["approved", "KYC_ALREADY_APPROVED"],
    ["submitted", "KYC_UNDER_REVIEW"],
    ["other", "KYC_SESSION_UNAVAILABLE"],
  ])("preserves the explicit %s conflict", async (status, code) => {
    mocks.rpc.mockReset().mockResolvedValue(row({ outcome: "unavailable", status }));
    const response = await POST();
    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe(code);
    expect(mocks.provider).not.toHaveBeenCalled();
  });
});
