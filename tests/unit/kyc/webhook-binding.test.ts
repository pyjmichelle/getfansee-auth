import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({
  rows: {} as Record<string, Record<string, unknown>[]>,
  failures: new Set<string>(),
  reads: 0,
  writes: [] as {
    table: string;
    op: string;
    filters: [string, unknown][];
    value: Record<string, unknown>;
  }[],
  zero: new Set<string>(),
}));
vi.mock("@/lib/env", () => ({ env: { DIDIT_WEBHOOK_SECRET: "fixture-webhook-secret" } }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/ambassador/bind", () => ({ transitionToKycVerified: vi.fn(async () => {}) }));
vi.mock("@/lib/constants/alpha", () => ({ isAlphaPhase: () => false }));
vi.mock("@/lib/kyc/didit-client", () => ({
  createDiditSession: vi.fn(),
  getDiditSessionDecision: vi.fn(),
}));
vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdminClient: () => ({
    async rpc(_name: string, args: Record<string, string>) {
      const session = state.rows.kyc_sessions.find(
        (row) => row.external_session_id === args.p_session_id
      );
      const current = state.rows.creator_verifications.find(
        (row) => row.user_id === session?.user_id
      );
      if (!session || !current || state.failures.has("creator_verifications:read"))
        return { data: null, error: { message: "binding unavailable" } };
      const fact_key = diditIdentityFactKey({
        session_id: args.p_session_id,
        status: args.p_external_status,
        webhook_type: args.p_webhook_type,
      });
      if (current.kyc_session_id !== args.p_session_id)
        return {
          data: { outcome: "skipped", reason: "superseded_session", fact_key },
          error: null,
        };
      if (
        state.failures.has("creator_verifications:update") ||
        state.zero.has("creator_verifications")
      )
        return { data: null, error: { message: "update failed" } };
      current.status = "approved";
      session.status = "approved";
      state.writes.push({
        table: "creator_verifications",
        op: "update",
        filters: [["user_id", session.user_id]],
        value: { status: "approved" },
      });
      return { data: { outcome: "applied", fact_key }, error: null };
    },
    from(table: string) {
      let op = "read";
      let value: Record<string, unknown> = {};
      const filters: [string, unknown][] = [];
      const result = (single = false) => {
        if (op === "read") state.reads++;
        if (state.failures.has(`${table}:${op}`))
          return { data: null, error: { message: "fixture failure" } };
        let rows = (state.rows[table] ?? []).filter((row) =>
          filters.every(([key, expected]) => row[key] === expected)
        );
        if (op !== "read") {
          state.writes.push({ table, op, filters: [...filters], value });
          if (state.zero.has(table)) rows = [];
          if (op === "update") rows.forEach((row) => Object.assign(row, value));
          else {
            rows = [value];
            (state.rows[table] ??= []).push(value);
          }
        }
        return { data: single ? (rows[0] ?? null) : rows, error: null };
      };
      const builder = {
        select: vi.fn(() => builder),
        eq: vi.fn((key: string, expected: unknown) => {
          filters.push([key, expected]);
          return builder;
        }),
        update: vi.fn((data: Record<string, unknown>) => {
          op = "update";
          value = data;
          return builder;
        }),
        insert: vi.fn((data: Record<string, unknown>) => {
          op = "insert";
          value = data;
          return builder;
        }),
        upsert: vi.fn((data: Record<string, unknown>) => {
          op = "upsert";
          value = data;
          return builder;
        }),
        maybeSingle: vi.fn(async () => result(true)),
        single: vi.fn(async () => result(true)),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve),
      };
      return builder;
    },
  }),
}));

import { POST } from "@/app/api/webhooks/didit/route";
import { processWebhookEvent, diditIdentityFactKey } from "@/lib/kyc/kyc-service";
import { applyVendorAgeDecision } from "@/lib/compliance/age-assurance";
const payload = (vendor_data = "B") => ({
  session_id: "session-A",
  status: "Approved",
  webhook_type: "status.updated",
  vendor_data,
  event_id: "fixture-event",
});
async function post(vendorData = "B") {
  const body = payload(vendorData);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", "fixture-webhook-secret")
    .update(`${timestamp}:${body.session_id}:${body.status}:${body.webhook_type}`)
    .digest("hex");
  return POST(
    new NextRequest("http://localhost/api/webhooks/didit", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "x-timestamp": timestamp, "x-signature-simple": signature },
    })
  );
}
beforeEach(() => {
  state.rows = {
    kyc_sessions: [{ external_session_id: "session-A", user_id: "A", status: "initiated" }],
    creator_verifications: [
      { user_id: "A", kyc_session_id: "session-A", status: "initiated" },
      { user_id: "B", kyc_session_id: "session-B", status: "initiated" },
    ],
    profiles: [{ id: "A" }, { id: "B" }],
    age_assurance_checks: [],
  };
  state.reads = 0;
  state.failures.clear();
  state.zero.clear();
  state.writes = [];
});

describe("signed Didit session local binding", () => {
  it.each([
    null,
    [],
    1,
    { ...payload(), session_id: {} },
    { ...payload(), status: {} },
    { ...payload(), webhook_type: [] },
  ])("rejects malformed payload %j without database writes", async (body) => {
    const response = await POST(
      new NextRequest("http://localhost/api/webhooks/didit", {
        method: "POST",
        body: JSON.stringify(body),
      })
    );
    expect(response.status).toBe(400);
    expect(state.reads).toBe(0);
    expect(state.writes).toEqual([]);
  });
  it.each(["B", "age:check-B"])(
    "cannot change subject or workflow with vendor_data %s",
    async (vendorData) => {
      expect((await post(vendorData)).status).toBe(200);
      expect(state.rows.creator_verifications[0].status).toBe("approved");
      expect(state.rows.creator_verifications[1].status).toBe("initiated");
      expect(state.rows.profiles[1]).toEqual({ id: "B" });
      expect(state.writes.some((w) => w.table === "age_assurance_checks")).toBe(false);
      for (const write of state.writes.filter((w) => w.op === "update")) {
        expect(
          write.filters.some(([key, val]) => (key === "user_id" || key === "id") && val === "A")
        ).toBe(true);
      }
    }
  );
  it("routes age from persisted provider/session even with creator vendor_data", async () => {
    state.rows.kyc_sessions = [];
    state.rows.age_assurance_checks = [
      { id: "check-A", provider: "didit", provider_session_id: "session-A", status: "pending" },
    ];
    expect((await post("B")).status).toBe(200);
    expect(state.rows.age_assurance_checks[0].status).toBe("passed");
    expect(state.writes).toHaveLength(1);
    expect(state.writes[0].filters).toEqual(
      expect.arrayContaining([
        ["id", "check-A"],
        ["provider_session_id", "session-A"],
        ["provider", "didit"],
      ])
    );
  });
  it.each(["error", "zero"])("returns 503 when age update fails with %s", async (mode) => {
    state.rows.kyc_sessions = [];
    state.rows.age_assurance_checks = [
      { id: "check-A", provider: "didit", provider_session_id: "session-A", status: "pending" },
    ];
    if (mode === "error") state.failures.add("age_assurance_checks:update");
    else state.zero.add("age_assurance_checks");
    expect((await post()).status).toBe(503);
    expect(state.rows.age_assurance_checks[0].status).toBe("pending");
    expect(state.writes.some((write) => write.table === "webhook_events")).toBe(false);
  });
  it.each(["both", "neither", "kyc-read", "age-read", "current-read"])(
    "fails closed without any write for %s",
    async (mode) => {
      if (mode === "both")
        state.rows.age_assurance_checks = [
          { id: "check", provider: "didit", provider_session_id: "session-A" },
        ];
      if (mode === "neither") state.rows.kyc_sessions = [];
      if (mode === "kyc-read") state.failures.add("kyc_sessions:read");
      if (mode === "age-read") state.failures.add("age_assurance_checks:read");
      if (mode === "current-read") state.failures.add("creator_verifications:read");
      expect((await post()).status).toBe(503);
      expect(state.writes).toEqual([]);
    }
  );
  it("safely skips an old local session without consuming a dedupe marker", async () => {
    state.rows.creator_verifications[0].kyc_session_id = "new-session";
    expect((await post()).status).toBe(200);
    expect(state.writes).toEqual([]);
  });
  it("does not process an owner's missing current record", async () => {
    state.rows.creator_verifications = [state.rows.creator_verifications[1]];
    expect((await post()).status).toBe(503);
    expect(state.writes).toEqual([]);
  });
  it("direct service calls also ignore spoofed vendor_data", async () => {
    expect((await processWebhookEvent(payload("B"))).processed).toBe(true);
    expect(state.rows.creator_verifications[1].status).toBe("initiated");
  });
  it.each(["error", "zero"])(
    "stops subsequent effects after conditional current update %s",
    async (mode) => {
      if (mode === "error") state.failures.add("creator_verifications:update");
      else state.zero.add("creator_verifications");
      expect((await post()).status).toBe(503);
      expect(
        state.writes.some((w) => ["profiles", "creators", "kyc_sessions"].includes(w.table))
      ).toBe(false);
    }
  );
});

describe("age update binding and write result", () => {
  const binding = { checkId: "check-A", sessionId: "session-A", provider: "didit" as const };
  beforeEach(() => {
    state.rows.age_assurance_checks = [
      { id: "check-A", provider: "didit", provider_session_id: "session-A", status: "pending" },
    ];
  });
  it.each(["other-session", "other-provider", "missing", "read-error", "write-error", "zero"])(
    "rejects %s",
    async (mode) => {
      if (mode === "other-session")
        state.rows.age_assurance_checks[0].provider_session_id = "other";
      if (mode === "other-provider") state.rows.age_assurance_checks[0].provider = "other";
      if (mode === "missing") state.rows.age_assurance_checks = [];
      if (mode === "read-error") state.failures.add("age_assurance_checks:read");
      if (mode === "write-error") state.failures.add("age_assurance_checks:update");
      if (mode === "zero") state.zero.add("age_assurance_checks");
      expect(await applyVendorAgeDecision(binding, "Approved")).toEqual({ handled: false });
    }
  );
  it("keeps a settled check terminal", async () => {
    state.rows.age_assurance_checks[0].status = "failed";
    expect(await applyVendorAgeDecision(binding, "Approved")).toEqual({ handled: true });
    expect(state.writes).toEqual([]);
  });
});
