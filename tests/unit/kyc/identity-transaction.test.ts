import { beforeEach, describe, expect, it, vi } from "vitest";
const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdminClient: () => ({ rpc }) }));
vi.mock("@/lib/kyc/didit-client", () => ({ createDiditSession: vi.fn() }));
import { diditIdentityFactKey, processWebhookEvent } from "@/lib/kyc/kyc-service";
import { shouldTransition } from "@/lib/kyc/didit-mapper";
const core = { session_id: "session-用户", status: "Approved", webhook_type: "status.updated" };
beforeEach(() => rpc.mockReset());
describe("identity fact transaction boundary", () => {
  it("keys only signed core across unsigned extras and clock changes", () => {
    expect(
      diditIdentityFactKey({
        ...core,
        event_id: "a",
        timestamp: 1,
        vendor_data: "owner-a",
        metadata: { a: 1 },
      })
    ).toBe(
      diditIdentityFactKey({
        ...core,
        event_id: "b",
        timestamp: 99999,
        vendor_data: "owner-b",
        decision: { status: "Declined" },
      })
    );
  });
  it.each(["session_id", "status", "webhook_type"] as const)(
    "changes key when signed %s changes",
    (key) => {
      expect(diditIdentityFactKey({ ...core, [key]: `${core[key]}x` })).not.toBe(
        diditIdentityFactKey(core)
      );
    }
  );
  it("passes only signed core to RPC", async () => {
    rpc.mockResolvedValue({
      data: { outcome: "applied", fact_key: diditIdentityFactKey(core) },
      error: null,
    });
    expect(
      await processWebhookEvent({ ...core, vendor_data: "spoof", event_id: "unsigned" })
    ).toEqual({ processed: true, isDuplicate: false });
    expect(rpc).toHaveBeenCalledExactlyOnceWith("apply_didit_identity_fact_v1", {
      p_session_id: core.session_id,
      p_external_status: core.status,
      p_webhook_type: core.webhook_type,
    });
  });
  it.each([
    null,
    [],
    true,
    {},
    { outcome: "applied" },
    { outcome: "surprise" },
    { outcome: "skipped", reason: "new-policy" },
  ])("fails closed for invalid response %j", async (data) => {
    rpc.mockResolvedValue({ data, error: null });
    expect((await processWebhookEvent(core)).processed).toBe(false);
  });
  it("does not accept applied with a mismatched fact", async () => {
    rpc.mockResolvedValue({ data: { outcome: "applied", fact_key: "other" }, error: null });
    expect((await processWebhookEvent(core)).processed).toBe(false);
  });
  it("does not accept an RPC error even alongside success data", async () => {
    rpc.mockResolvedValue({
      data: { outcome: "applied", fact_key: diditIdentityFactKey(core) },
      error: { message: "audit failed" },
    });
    expect((await processWebhookEvent(core)).processed).toBe(false);
  });
  it.each(["duplicate", "skipped"])("accepts known %s", async (outcome) => {
    rpc.mockResolvedValue({
      data: { outcome, fact_key: diditIdentityFactKey(core), reason: "invalid_transition" },
      error: null,
    });
    expect((await processWebhookEvent(core)).processed).toBe(true);
  });
  it.each([
    "approved",
    "declined",
    "expired",
    "error",
    "resubmission_required",
    "not_started",
  ] as const)("keeps %s immutable in the same session", (status) => {
    expect(shouldTransition(status, "approved")).toBe(false);
    expect(shouldTransition(status, "in_progress")).toBe(false);
  });
});
