import { NextRequest } from "next/server";
import { GET as callback } from "@/app/api/age-assurance/callback/route";
import { createHash } from "crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  row: {} as Record<string, unknown> | null,
  operations: [] as { op: string; filters: [string, unknown][]; value: Record<string, unknown> }[],
  failRead: false,
  failWrite: false,
  zero: false,
  beforeWrite: null as (() => void) | null,
  decision: vi.fn(),
  create: vi.fn(),
}));
vi.mock("@/lib/env", () => ({ env: { DIDIT_AGE_ESTIMATION_WORKFLOW_ID: "workflow" } }));
vi.mock("@/lib/kyc/didit-client", () => ({
  getDiditSessionDecision: state.decision,
  createDiditSession: state.create,
}));
vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdminClient: () => ({
    from: () => {
      let op = "read";
      let value: Record<string, unknown> = {};
      const filters: [string, unknown][] = [];
      const run = (single = false) => {
        state.operations.push({ op, filters: [...filters], value });
        if ((op === "read" && state.failRead) || (op !== "read" && state.failWrite))
          return { data: null, error: { message: "fixture error" } };
        if (op === "update") {
          const before = state.beforeWrite;
          state.beforeWrite = null;
          before?.();
        }
        let rows =
          state.row &&
          filters.every(([key, expected]) =>
            key === "expires_at>"
              ? typeof state.row?.expires_at === "string" &&
                Date.parse(state.row.expires_at) > Date.parse(String(expected))
              : state.row?.[key] === expected
          )
            ? [state.row]
            : [];
        if (op === "insert") {
          state.row = { ...value, id: "check-A" };
          rows = [state.row];
        }
        if (op === "update") {
          if (state.zero) rows = [];
          rows.forEach((row) => Object.assign(row, value));
        }
        return {
          data: single ? (rows[0] ? { ...rows[0] } : null) : rows.map((row) => ({ ...row })),
          error: null,
        };
      };
      const builder = {
        select: () => builder,
        eq: (key: string, expected: unknown) => {
          filters.push([key, expected]);
          return builder;
        },
        is: (key: string, expected: unknown) => {
          filters.push([key, expected]);
          return builder;
        },
        gt: (key: string, expected: unknown) => {
          filters.push([`${key}>`, expected]);
          return builder;
        },
        update: (data: Record<string, unknown>) => {
          op = "update";
          value = data;
          return builder;
        },
        insert: (data: Record<string, unknown>) => {
          op = "insert";
          value = data;
          return builder;
        },
        maybeSingle: async () => run(true),
        single: async () => run(true),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(run()).then(resolve),
      };
      return builder;
    },
  }),
}));
import {
  applyVendorAgeDecision,
  claimPassedAgeCheck,
  finaliseVendorAgeCheck,
  startVendorAgeCheck,
} from "@/lib/compliance/age-assurance";
const binding = { checkId: "check-A", sessionId: "session-A", provider: "didit" as const };
const terminal = (status: string) =>
  Object.assign(state.row!, {
    status,
    expires_at: status === "passed" ? "2099-01-01T00:00:00.000Z" : null,
  });
beforeEach(() => {
  state.row = {
    id: "check-A",
    provider: "didit",
    provider_session_id: "session-A",
    status: "pending",
    method: "document",
    country: "US",
    claimed_at: null,
    expires_at: null,
    claim_secret_hash: createHash("sha256").update("secret").digest("hex"),
  };
  state.operations = [];
  state.failRead = state.failWrite = state.zero = false;
  state.beforeWrite = null;
  state.decision.mockReset().mockResolvedValue({ status: "Approved" });
  state.create.mockReset().mockResolvedValue({
    session_id: "session-A",
    verification_url: "https://vendor.invalid/check",
  });
});

describe("bound terminal CAS", () => {
  it.each([
    ["Approved", "Declined", "passed"],
    ["Declined", "Approved", "failed"],
  ])("callback %s wins against webhook %s", async (first, late, persisted) => {
    state.decision.mockResolvedValue({ status: first });
    expect((await finaliseVendorAgeCheck("check-A")).outcome).toBe(persisted);
    expect(await applyVendorAgeDecision(binding, late)).toEqual({ handled: true });
    expect(state.row?.status).toBe(persisted);
    const writes = state.operations.filter((item) => item.op === "update");
    expect(writes).toHaveLength(1);
    expect(writes[0].filters).toEqual(
      expect.arrayContaining([
        ["id", "check-A"],
        ["provider", "didit"],
        ["provider_session_id", "session-A"],
        ["status", "pending"],
      ])
    );
    const expiry = state.row?.expires_at;
    await finaliseVendorAgeCheck("check-A");
    expect(state.row?.expires_at).toBe(expiry);
  });
  it.each([
    ["Approved", "Declined", "failed"],
    ["Declined", "Approved", "passed"],
  ])("webhook wins during callback %s", async (callback, webhook, persisted) => {
    state.decision.mockImplementation(async () => {
      await applyVendorAgeDecision(binding, webhook);
      return { status: callback };
    });
    expect((await finaliseVendorAgeCheck("check-A")).outcome).toBe(persisted);
    expect(state.row?.status).toBe(persisted);
  });
  it.each(["passed", "failed"])("zero-row CAS reads concurrent %s winner", async (winner) => {
    state.beforeWrite = () => terminal(winner);
    expect((await finaliseVendorAgeCheck("check-A")).outcome).toBe(winner);
    expect(state.row?.status).toBe(winner);
  });
  it.each(["passed", "failed"])(
    "webhook accepts a concurrent persisted %s winner",
    async (winner) => {
      state.beforeWrite = () => terminal(winner);
      expect(await applyVendorAgeDecision(binding, "Approved")).toEqual({ handled: true });
      expect(state.row?.status).toBe(winner);
    }
  );
  it("a nonterminal vendor reply still returns a concurrently persisted decision", async () => {
    state.decision.mockImplementation(async () => {
      await applyVendorAgeDecision(binding, "Declined");
      return { status: "In Review" };
    });
    expect((await finaliseVendorAgeCheck("check-A")).outcome).toBe("failed");
  });
  it.each(["provider", "provider_session_id"])("rejects changed %s during CAS", async (field) => {
    state.beforeWrite = () => {
      state.row![field] = "replacement";
    };
    await expect(finaliseVendorAgeCheck("check-A")).rejects.toThrow();
    expect(state.row?.status).toBe("pending");
  });
  it.each(["read", "write", "zero", "missing", "unknown"])(
    "callback fails closed on %s",
    async (mode) => {
      if (mode === "read") state.failRead = true;
      if (mode === "write") state.failWrite = true;
      if (mode === "zero") state.zero = true;
      if (mode === "missing") state.row = null;
      if (mode === "unknown") state.row!.status = "unexpected";
      await expect(finaliseVendorAgeCheck("check-A")).rejects.toThrow();
      expect(state.row?.status).not.toBe("passed");
      expect(await applyVendorAgeDecision(binding, "Approved")).toEqual({ handled: false });
    }
  );
  it("does not report success if the persisted reread fails", async () => {
    state.beforeWrite = () => {
      state.failRead = true;
    };
    await expect(finaliseVendorAgeCheck("check-A")).rejects.toThrow();
    expect(state.row?.status).toBe("passed");
  });
  it.each(["provider", "provider_session_id"])("webhook refuses nonmatching %s", async (field) => {
    state.row![field] = "other";
    expect(await applyVendorAgeDecision(binding, "Approved")).toEqual({ handled: false });
    expect(state.row?.status).toBe("pending");
  });
  it.each(["In Review", "unknown"])("preserves pending %s", async (status) => {
    state.decision.mockResolvedValue({ status });
    expect((await finaliseVendorAgeCheck("check-A")).outcome).toBe("pending");
    expect(state.operations.filter((op) => op.op === "update")).toHaveLength(0);
  });
  it.each(["claimed", "expired", "invalid-expiry"])(
    "rejects %s passed check and refuses a claim",
    async (mode) => {
      terminal("passed");
      if (mode === "claimed") state.row!.claimed_at = "2026-01-01";
      else state.row!.expires_at = mode === "expired" ? "2000-01-01" : null;
      await expect(finaliseVendorAgeCheck("check-A")).rejects.toThrow();
      expect(await claimPassedAgeCheck("check-A", "secret")).toBe(false);
    }
  );
  it("claim remains secret-bound, single-use and expiry-bound", async () => {
    terminal("passed");
    expect(await claimPassedAgeCheck("check-A", "wrong")).toBe(false);
    expect(await claimPassedAgeCheck("check-A", "secret")).toBe(true);
    expect(await claimPassedAgeCheck("check-A", "secret")).toBe(false);
    const filters = state.operations.filter((op) => op.op === "update")[1].filters;
    expect(filters).toEqual(
      expect.arrayContaining([
        ["claimed_at", null],
        ["status", "passed"],
      ])
    );
    expect(filters.some(([key]) => key === "expires_at>")).toBe(true);
  });
  it.each(["zero", "write"])(
    "start never returns hosted success when session binding %s fails",
    async (mode) => {
      if (mode === "zero") state.zero = true;
      else state.failWrite = true;
      expect(
        await startVendorAgeCheck({
          requiredTier: "document",
          method: "age_estimation",
          geo: { country: "US", region: "TX" },
          ipHash: null,
          userAgent: null,
          userId: null,
          next: "/home",
          siteUrl: "https://example.invalid",
        })
      ).toHaveProperty("error");
    }
  );
  it("provider creation failure only closes the unbound pending row", async () => {
    state.create.mockRejectedValue(new Error("offline"));
    expect(
      await startVendorAgeCheck({
        requiredTier: "document",
        method: "age_estimation",
        geo: { country: "US", region: "TX" },
        ipHash: null,
        userAgent: null,
        userId: null,
        next: "/home",
        siteUrl: "https://example.invalid",
      })
    ).toHaveProperty("error");
    expect(state.row?.status).toBe("failed");
    expect(state.operations.filter((op) => op.op === "update")[0].filters).toContainEqual([
      "provider_session_id",
      null,
    ]);
  });
});

describe("browser callback cookie authorization", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const request = (secret?: string) =>
    new NextRequest(`https://example.invalid/api/age-assurance/callback?check=${id}`, {
      headers: secret
        ? {
            cookie: `fs_age_claim=${id}.${secret}`,
            "x-gfs-test-country": "US",
            "x-gfs-test-region": "TX",
          }
        : {},
    });
  beforeEach(() => {
    state.row!.id = id;
    vi.stubEnv("AGE_ASSURANCE_SECRET", "fixture-signing-secret-at-least-32-characters");
  });
  it("identifier alone cannot resolve or claim the check", async () => {
    const response = await callback(request());
    expect(response.headers.get("location")).toContain("status=invalid");
    expect(response.cookies.get("gfs_age_assurance")).toBeUndefined();
    expect(state.operations).toHaveLength(0);
  });
  it("wrong secret cannot issue a gate cookie after a vendor pass", async () => {
    const response = await callback(request("wrong"));
    expect(response.headers.get("location")).toContain("status=invalid");
    expect(response.cookies.get("gfs_age_assurance")).toBeUndefined();
    expect(state.row?.claimed_at).toBeNull();
  });
  it("a valid secret claims a passed check once and clears its secret cookie", async () => {
    const response = await callback(request("secret"));
    expect(response.headers.get("location")).toBe("https://example.invalid/home");
    expect(response.cookies.get("gfs_age_assurance")?.value).toBeTruthy();
    expect(response.cookies.get("fs_age_claim")?.value).toBe("");
    expect(state.row?.claimed_at).toBeTruthy();
    await expect(callback(request("secret"))).rejects.toThrow("already claimed");
  });
  it("an unknown persistence failure does not masquerade as declined", async () => {
    state.failRead = true;
    await expect(callback(request("secret"))).rejects.toThrow("unavailable");
    expect(state.row?.claimed_at).toBeNull();
  });
});
