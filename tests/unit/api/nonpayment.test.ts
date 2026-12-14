import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as stripe } from "@/app/api/payments/create-checkout-session/route";
import { POST as invoice } from "@/app/api/payments/nowpayments/create-invoice/route";
import { POST as payram } from "@/app/api/payments/payram/create-payment/route";
import { POST as recharge } from "@/app/api/wallet/recharge/route";
import { POST as tip } from "@/app/api/tip/route";
import { POST as subscribe } from "@/app/api/subscribe/route";
import { POST as unlock } from "@/app/api/unlock/route";
import { POST as method } from "@/app/api/creator/payout-methods/route";
import { POST as withdrawal } from "@/app/api/creator/withdrawals/route";
import { POST as decide } from "@/app/api/admin/withdrawals/route";
import { POST as approve } from "@/app/api/admin/commissions/[id]/approve/route";
import { POST as accrue } from "@/app/api/admin/commissions/accrue/route";
import { GET as cron } from "@/app/api/cron/referral-accrual/route";
import { decideWithdrawal } from "@/lib/payouts";
import { runAccrual } from "@/lib/ambassador/accrual";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";

vi.mock("@/lib/authz", () => ({
  requireAdmin: async () => ({ user: { id: "admin" } }),
  requireVerifiedCreator: vi.fn(),
  requireUser: vi.fn(),
}));
vi.mock("@/lib/auth-server", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/email", () => ({}));
vi.mock("@/lib/paywall", () => ({}));
vi.mock("@/lib/wallet-spend", () => ({}));
vi.mock("@/lib/payram-orders", () => ({}));
vi.mock("@/lib/payram", () => ({ isPayramEnabled: () => true }));
vi.mock("@/lib/nowpayments", () => ({ isNowPaymentsEnabled: () => true }));
vi.mock("@/lib/stripe", () => ({ isStripeFiatEnabled: () => true, stripe: {} }));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdminClient: vi.fn() }));
vi.mock("@/lib/payouts", () => ({ decideWithdrawal: vi.fn(async () => ({ success: true })) }));
vi.mock("@/lib/ambassador/accrual", () => ({ runAccrual: vi.fn() }));

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NEW_PAYMENTS_ENABLED", undefined);
  vi.stubEnv("NEXT_PUBLIC_CRYPTO_TOPUP_ENABLED", "true");
  vi.stubEnv("PAYRAM_ENABLED", "true");
  vi.stubEnv("PAYRAM_API_KEY", "fixture");
  vi.stubEnv("PAYRAM_BASE_URL", "https://example.invalid");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

function post(decision = "paid") {
  return new NextRequest("https://example.invalid", {
    method: "POST",
    body: JSON.stringify({ decision, requestId: "fixture", reason: "test" }),
  });
}

it.each([
  ["stripe", stripe, 503],
  ["nowpayments", invoice, 503],
  ["payram", payram, 503],
  ["recharge", recharge, 403],
  ["tip", tip, 403],
  ["subscribe", subscribe, 403],
  ["unlock", unlock, 403],
  ["payout method", method, 403],
  ["withdrawal", withdrawal, 403],
  ["mark paid", decide, 403],
  ["commission accrual", accrue, 403],
  [
    "commission approval",
    (req: NextRequest) => approve(req, { params: Promise.resolve({ id: "fixture" }) }),
    403,
  ],
] as const)("blocks %s with all legacy flags enabled", async (_, handler, status) => {
  expect((await handler(post())).status).toBe(status);
  expect(getSupabaseAdminClient).not.toHaveBeenCalled();
  expect(decideWithdrawal).not.toHaveBeenCalled();
  expect(runAccrual).not.toHaveBeenCalled();
});

it("skips authenticated scheduled accrual", async () => {
  vi.stubEnv("CRON_SECRET", "fixture");
  const response = await cron(
    new NextRequest("https://example.invalid", { headers: { authorization: "Bearer fixture" } })
  );
  expect(await response.json()).toMatchObject({ skipped: true, reason: "payments_disabled" });
  expect(runAccrual).not.toHaveBeenCalled();
});

it("allows an admin to release a reserved withdrawal", async () => {
  expect((await decide(post("rejected"))).status).toBe(200);
  expect(decideWithdrawal).toHaveBeenCalledWith(
    expect.objectContaining({ decision: "rejected", adminId: "admin" })
  );
});

it.each(["false", "", "TRUE"])("explicit stop %j overrides dev and test flags", async (value) => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("NEW_PAYMENTS_ENABLED", value);
  expect((await recharge(post())).status).toBe(403);
  expect((await tip(post())).status).toBe(403);
  expect((await payram(post())).status).toBe(503);
});
