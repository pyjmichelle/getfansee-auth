import { describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ throws: false }));
vi.mock("@/lib/supabase-universal", () => ({
  getSupabaseUniversalClient: async () => {
    if (state.throws) throw new Error("internal credentials");
    const q = {
      select: () => q,
      eq: () => q,
      gt: () => q,
      in: () => q,
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: null, error: { message: "private entitlement detail" } }).then(
          resolve
        ),
    };
    return { from: () => q };
  },
}));
vi.mock("@/lib/subscriptions", () => ({
  resolveSubscriptionUserColumn: async () => "subscriber_id",
}));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdminClient: vi.fn() }));
vi.mock("@/lib/wallet-spend", () => ({ spendWalletOnPpv: vi.fn() }));
import { batchCheckSubscriptions, batchCheckPurchases } from "@/lib/paywall";
import { EntitlementLookupError } from "@/lib/access-errors";
describe("strict entitlement queries preserve legacy denial", () => {
  it.each([batchCheckSubscriptions, batchCheckPurchases])(
    "legacy caller receives false while strict caller gets generic error",
    async (check) => {
      for (const throws of [false, true]) {
        state.throws = throws;
        expect((await check("viewer", ["content"])).get("content")).toBe(false);
        await expect(check("viewer", ["content"], true)).rejects.toBeInstanceOf(
          EntitlementLookupError
        );
        await expect(check("viewer", ["content"], true)).rejects.toThrow(
          "Content access temporarily unavailable"
        );
      }
    }
  );
});
