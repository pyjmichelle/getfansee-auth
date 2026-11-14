import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { Errors } from "@/lib/http-errors";

const mocks = vi.hoisted(() => {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    contains: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn(),
    insert: vi.fn(),
  };
  const admin = { from: vi.fn(() => query), rpc: vi.fn() };
  return { query, admin, getAdmin: vi.fn(() => admin), requireUser: vi.fn() };
});

vi.mock("@/lib/authz", () => ({ requireUser: mocks.requireUser }));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdminClient: mocks.getAdmin }));

import { POST } from "@/app/api/wallet/recharge/route";

function request(amount: number = 12.34) {
  return new NextRequest("http://localhost/api/wallet/recharge", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": "isolated-topup" },
    body: JSON.stringify({ amount, userId: "other-user" }),
  });
}

function setTestFlags(e2e: boolean, playwright: boolean, publicTest: boolean) {
  vi.stubEnv("E2E", e2e ? "1" : "");
  vi.stubEnv("PLAYWRIGHT_TEST_MODE", playwright ? "true" : "");
  vi.stubEnv("NEXT_PUBLIC_TEST_MODE", publicTest ? "true" : "");
}

const FLAG_COMBINATIONS = [
  [false, false, false],
  [true, false, false],
  [false, true, false],
  [false, false, true],
  [true, true, false],
  [true, false, true],
  [false, true, true],
  [true, true, true],
] as const;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("VERCEL_ENV", "preview");
  vi.stubEnv("VITEST", "true");
  setTestFlags(false, false, false);
  mocks.requireUser.mockResolvedValue({ user: { id: "current-user" } });
  mocks.query.maybeSingle.mockResolvedValue({ data: null, error: null });
  mocks.query.insert.mockResolvedValue({ error: null });
  mocks.admin.rpc.mockResolvedValue({
    data: { success: true, balance_cents: 1234 },
    error: null,
  });
});

afterEach(() => vi.unstubAllEnvs());

describe.each([
  ["production", ""],
  ["production", "preview"],
  ["production", "production"],
  ["development", "production"],
  ["test", "production"],
] as const)("mock recharge production boundary (%s/%s)", (node, vercel) => {
  it.each(FLAG_COMBINATIONS)(
    "rejects with E2E=%s, Playwright=%s, public test=%s even for an authenticated user",
    async (e2e, playwright, publicTest) => {
      vi.stubEnv("NODE_ENV", node);
      vi.stubEnv("VERCEL_ENV", vercel);
      setTestFlags(e2e, playwright, publicTest);
      const response = await POST(request());
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ success: false });
      expect(mocks.requireUser).not.toHaveBeenCalled();
      expect(mocks.getAdmin).not.toHaveBeenCalled();
      expect(mocks.admin.from).not.toHaveBeenCalled();
      expect(mocks.query.insert).not.toHaveBeenCalled();
      expect(mocks.admin.rpc).not.toHaveBeenCalled();
    }
  );
});

describe("isolated nonproduction recharge", () => {
  it.each([
    ["E2E", "1"],
    ["PLAYWRIGHT_TEST_MODE", "true"],
    ["NEXT_PUBLIC_TEST_MODE", "true"],
  ] as const)("preserves %s test recharge using the authenticated user", async (key, value) => {
    vi.stubEnv(key, value);
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, balance: 12.34 });
    expect(mocks.requireUser).toHaveBeenCalledOnce();
    expect(mocks.query.insert).toHaveBeenCalledWith({
      user_id: "current-user",
      type: "deposit",
      amount_cents: 1234,
      status: "completed",
      metadata: { payment_method: "mock", idempotency_key: "isolated-topup" },
    });
    expect(mocks.admin.rpc).toHaveBeenCalledWith("increment_wallet_available", {
      p_user_id: "current-user",
      p_cents: 1234,
    });
  });

  it("retains the existing development-only override without test flags", async () => {
    vi.stubEnv("NODE_ENV", "development");
    expect((await POST(request())).status).toBe(200);
    expect(mocks.admin.rpc).toHaveBeenCalledOnce();
  });

  it("does not allow VITEST alone to enable mock recharge", async () => {
    expect((await POST(request())).status).toBe(403);
    expect(mocks.getAdmin).not.toHaveBeenCalled();
    expect(mocks.admin.rpc).not.toHaveBeenCalled();
  });

  it("retains authentication before any admin operation", async () => {
    vi.stubEnv("E2E", "1");
    mocks.requireUser.mockRejectedValue(Errors.UNAUTHORIZED);
    expect((await POST(request())).status).toBe(401);
    expect(mocks.getAdmin).not.toHaveBeenCalled();
    expect(mocks.admin.rpc).not.toHaveBeenCalled();
  });

  it.each([0, -1])("retains amount rejection for %s without an admin operation", async (amount) => {
    vi.stubEnv("E2E", "1");
    expect((await POST(request(amount))).status).toBe(400);
    expect(mocks.getAdmin).not.toHaveBeenCalled();
    expect(mocks.admin.rpc).not.toHaveBeenCalled();
  });

  it("keeps idempotent responses from incrementing an already credited wallet", async () => {
    vi.stubEnv("E2E", "1");
    mocks.query.maybeSingle
      .mockResolvedValueOnce({ data: { id: "existing-deposit" }, error: null })
      .mockResolvedValueOnce({ data: { available_balance_cents: 5000 }, error: null });
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, balance: 50, idempotent: true });
    expect(mocks.query.insert).not.toHaveBeenCalled();
    expect(mocks.admin.rpc).not.toHaveBeenCalled();
  });
});
