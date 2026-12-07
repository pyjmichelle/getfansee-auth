import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { HttpError } from "@/lib/http-errors";

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  provider: vi.fn(),
  auth: vi.fn(),
  admin: vi.fn(),
  results: [] as unknown[],
}));
vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdminClient: () => ({ from: mocks.from, rpc: mocks.rpc }),
}));
vi.mock("@/lib/kyc/didit-client", () => ({ createDiditSession: mocks.provider }));
vi.mock("@/lib/ambassador/bind", () => ({ transitionToKycVerified: vi.fn() }));
vi.mock("@/lib/authz", () => ({ requireUser: mocks.auth, requireAdmin: mocks.admin }));
vi.mock("@/lib/env", () => ({ env: { NEXT_PUBLIC_APP_URL: "https://example.test" } }));
import {
  createOrResumeSession,
  getKycStatus,
  getKycVerification,
  getKycVerificationsForAdmin,
} from "@/lib/kyc/kyc-service";
import { KYC_STATUS, parseStoredKycStatus } from "@/lib/kyc/kyc-status";
import { GET as statusGET } from "@/app/api/kyc/status/route";
import { GET as verificationGET } from "@/app/api/kyc/verification/route";
import { POST as sessionPOST } from "@/app/api/kyc/session/route";
import { GET as adminGET, PATCH } from "@/app/api/admin/kyc/route";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.results = [];
  mocks.rpc.mockImplementation(async () => mocks.results.shift());
  mocks.auth.mockResolvedValue({ user: { id: "u" }, profile: {} });
  mocks.admin.mockResolvedValue({ user: { id: "a" }, profile: { role: "admin" } });
  mocks.provider.mockResolvedValue({
    session_id: "session",
    verification_url: "https://provider.test",
    session_token: "secret",
  });
  mocks.from.mockImplementation(() => {
    const result = mocks.results.shift();
    const builder: Record<string, unknown> = {};
    for (const method of ["select", "eq", "in", "order", "insert", "upsert", "update"])
      builder[method] = vi.fn(() => builder);
    builder.maybeSingle = vi.fn(async () => result);
    builder.single = vi.fn(async () => {
      const ownerFilter = vi
        .mocked(builder.eq as ReturnType<typeof vi.fn>)
        .mock.calls.find(([column]) => column === "user_id");
      const data = (result as { data?: { user_id?: string } })?.data;
      if (ownerFilter && data?.user_id && data.user_id !== ownerFilter[1]) {
        return { data: null, error: { code: "PGRST116", message: "No matching session" } };
      }
      return result;
    });
    builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve);
    return builder;
  });
});
const row = (data: unknown) => ({ data, error: null });
const fail = {
  data: null,
  error: { code: "PGRST116", message: "multiple rows or provider secret" },
};
function privateResponse(response: Response) {
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("vary")).toBe("Cookie");
}

describe("stored KYC contract", () => {
  it.each(Object.values(KYC_STATUS))("reads actual %s", async (status) => {
    mocks.results = [row({ status })];
    expect((await getKycStatus("u")).status).toBe(status);
  });
  it.each([
    ["pending", "submitted"],
    ["rejected", "declined"],
    ["bogus", "error"],
    [null, "error"],
  ])("normalizes %s", (value, expected) => expect(parseStoredKycStatus(value)).toBe(expected));
  it("only an absent row produces not_started", async () => {
    mocks.results = [row(null)];
    expect((await getKycStatus("u")).status).toBe("not_started");
  });
  it("does not treat PGRST116 errors as no row", async () => {
    mocks.results = [fail];
    await expect(getKycStatus("u")).rejects.toThrow();
    mocks.results = [fail];
    await expect(getKycVerification("u")).rejects.toThrow();
  });
  it("fails on a broken fallback session read", async () => {
    mocks.results = [row({ status: "initiated", kyc_session_id: "session" }), fail];
    await expect(getKycStatus("u")).rejects.toThrow();
  });
  it("fails on session reservation errors", async () => {
    mocks.results = [fail];
    await expect(createOrResumeSession("u", "https://example.test")).rejects.toThrow();
  });
  it("does not call provider when resume read fails", async () => {
    mocks.results = [fail];
    await expect(createOrResumeSession("u", "url")).rejects.toThrow();
    expect(mocks.provider).not.toHaveBeenCalled();
  });
});

describe("private safe routes", () => {
  it.each([statusGET, sessionPOST])(
    "does not return another owner's session URL from a polluted session reference",
    async (handler) => {
      mocks.results = [
        row({ status: "initiated", kyc_session_id: "other-session" }),
        row({
          user_id: "another-user",
          external_session_id: "other-session",
          verification_url: "https://provider.test/other-owner-secret",
          session_token: "other-owner-secret",
        }),
      ];
      if (handler === sessionPOST) mocks.results = [fail];
      const response = await handler();
      privateResponse(response);
      expect(response.status).toBe(503);
      expect(await response.text()).not.toContain("other-owner-secret");
      expect(mocks.provider).not.toHaveBeenCalled();
    }
  );
  it("redacts provider failures instead of returning a successful session", async () => {
    mocks.results = [row({ outcome: "reserved", attempt_id: "attempt" })];
    mocks.provider.mockRejectedValue(new Error("provider secret https://provider.test/token"));
    const response = await sessionPOST();
    privateResponse(response);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      success: false,
      error: "KYC_SERVICE_UNAVAILABLE",
      code: "KYC_SERVICE_UNAVAILABLE",
      message: "Identity verification is temporarily unavailable. Please try again later.",
    });
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it.each([0, 1, 2])("returns safe 503 on session write stage %s", async (stage) => {
    const steps = [
      row({ outcome: "reserved", attempt_id: "attempt" }),
      row({ id: "attempt" }),
      row({ outcome: "created", session_id: "session", verification_url: "https://provider.test" }),
    ];
    steps[stage] = fail;
    mocks.results = steps;
    const response = await sessionPOST();
    privateResponse(response);
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("secret");
    expect(mocks.from).toHaveBeenCalledTimes(stage === 0 ? 0 : 1);
  });
  it("keeps creation continuation usable without exposing the session token", async () => {
    mocks.results = [
      row({ outcome: "reserved", attempt_id: "attempt" }),
      row({ id: "attempt" }),
      row({
        outcome: "created",
        session_id: "session",
        verification_url: "https://provider.test",
        session_token: "secret",
      }),
    ];
    const response = await sessionPOST();
    privateResponse(response);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      sessionId: "session",
      verificationUrl: "https://provider.test",
      isExisting: false,
    });
  });
  it("resumes without creating a provider session or exposing its token", async () => {
    mocks.results = [
      row({
        outcome: "existing",
        session_id: "session",
        verification_url: "https://provider.test",
        session_token: "secret",
      }),
    ];
    const response = await sessionPOST();
    privateResponse(response);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.verificationUrl).toBe("https://provider.test");
    expect(body.isExisting).toBe(true);
    expect(JSON.stringify(body)).not.toContain("secret");
    expect(mocks.provider).not.toHaveBeenCalled();
  });
  it("returns an explicit status DTO without provider payload or identity documents", async () => {
    mocks.results = [
      row({
        status: "approved",
        kyc_verification_url: "https://provider.test/secret",
        session_token: "secret",
        kyc_raw_payload: { secret: true },
        id_doc_urls: ["secret"],
      }),
    ];
    const response = await statusGET();
    privateResponse(response);
    const body = await response.json();
    expect(body.status).toBe("approved");
    expect(body.verificationUrl).toBeNull();
    expect(JSON.stringify(body)).not.toContain("secret");
  });
  it("keeps a continuation URL available for an active status", async () => {
    mocks.results = [row({ status: "in_progress", kyc_verification_url: "https://provider.test" })];
    const response = await statusGET();
    privateResponse(response);
    expect((await response.json()).verificationUrl).toBe("https://provider.test");
  });
  it.each([statusGET, verificationGET, sessionPOST, adminGET])(
    "returns safe 503 on data failure",
    async (handler) => {
      mocks.results = [fail];
      const response = await handler();
      privateResponse(response);
      expect(response.status).toBe(503);
      expect(await response.text()).not.toContain("secret");
    }
  );
  it.each([statusGET, verificationGET, sessionPOST, adminGET])(
    "keeps auth failure private",
    async (handler) => {
      mocks.auth.mockRejectedValue(new HttpError(401, "UNAUTHORIZED", "Authentication required"));
      mocks.admin.mockRejectedValue(new HttpError(403, "FORBIDDEN_ADMIN", "Admin access required"));
      const response = await handler();
      expect([401, 403]).toContain(response.status);
      privateResponse(response);
      expect(mocks.from).not.toHaveBeenCalled();
    }
  );
  it("normalizes verification DTO", async () => {
    mocks.results = [
      row({
        id: "v",
        status: "rejected",
        reviewed_at: null,
        rejection_reason: null,
        kyc_raw_payload: { secret: true },
        id_doc_urls: ["secret"],
      }),
    ];
    const response = await verificationGET();
    privateResponse(response);
    expect((await response.json()).verification).toEqual({
      id: "v",
      status: "declined",
      reviewed_at: null,
      rejection_reason: null,
    });
  });
  it("reads profiles separately and returns an explicit safe DTO", async () => {
    mocks.results = [
      row([
        {
          id: "v",
          user_id: "u",
          status: "pending",
          id_doc_urls: ["secret"],
          kyc_raw_payload: { secret: true },
        },
      ]),
      row([{ id: "u", display_name: "Name" }]),
    ];
    const result = await getKycVerificationsForAdmin();
    expect(mocks.from.mock.calls.map(([table]) => table)).toEqual([
      "creator_verifications",
      "profiles",
    ]);
    expect(result[0].status).toBe("submitted");
    expect(JSON.stringify(result)).not.toContain("secret");
    expect(result[0].user.display_name).toBe("Name");
  });
  it("fails when profile lookup fails", async () => {
    mocks.results = [row([{ user_id: "u", status: "pending" }]), fail];
    expect((await adminGET()).status).toBe(503);
  });
  it.each([null, {}, "unexpected", 0])(
    "rejects an invalid verification collection %j without a profile query",
    async (data) => {
      mocks.results = [row(data)];
      const response = await adminGET();
      privateResponse(response);
      expect(response.status).toBe(503);
      expect((await response.json()).code).toBe("KYC_SERVICE_UNAVAILABLE");
      expect(mocks.from).toHaveBeenCalledTimes(1);
    }
  );
  it.each([null, {}, "unexpected", 0])("rejects an invalid profile collection %j", async (data) => {
    mocks.results = [row([{ user_id: "u", status: "pending" }]), row(data)];
    const response = await adminGET();
    privateResponse(response);
    expect(response.status).toBe(503);
    expect((await response.json()).code).toBe("KYC_SERVICE_UNAVAILABLE");
    expect(mocks.from).toHaveBeenCalledTimes(2);
  });
  it("allows a missing profile row in a successful empty profile collection", async () => {
    mocks.results = [row([{ id: "v", user_id: "u", status: "pending" }]), row([])];
    const response = await adminGET();
    privateResponse(response);
    expect(response.status).toBe(200);
    expect((await response.json()).verifications[0].user).toEqual({ display_name: null });
  });
  it("returns a private empty admin list only after a successful read", async () => {
    mocks.results = [row([])];
    const response = await adminGET();
    privateResponse(response);
    expect(await response.json()).toEqual({ verifications: [], manualReviewAvailable: false });
    expect(mocks.from).toHaveBeenCalledTimes(1);
  });
});

describe("manual review safety block", () => {
  const valid = { verificationId: "00000000-0000-4000-8000-000000000001", approve: true };
  const request = (value: unknown) =>
    new NextRequest("https://example.test/api/admin/kyc", {
      method: "PATCH",
      body: JSON.stringify(value),
    });
  it.each([valid, { ...valid, approve: false, reason: "Rejected" }])(
    "returns 409 with zero DB operations",
    async (body) => {
      const response = await PATCH(request(body));
      expect(response.status).toBe(409);
      expect((await response.json()).code).toBe("KYC_MANUAL_REVIEW_UNAVAILABLE");
      privateResponse(response);
      expect(mocks.from).not.toHaveBeenCalled();
    }
  );
  it.each([
    {},
    null,
    { ...valid, verificationId: "invalid" },
    { ...valid, approve: "true" },
    { ...valid, reason: 1 },
    { ...valid, reason: " " },
    { ...valid, reason: "x".repeat(1001) },
    { ...valid, extra: true },
  ])("strictly rejects malformed input", async (body) => {
    expect((await PATCH(request(body))).status).toBe(400);
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it("checks admin before parsing or database access", async () => {
    mocks.admin.mockRejectedValue(new HttpError(403, "FORBIDDEN_ADMIN", "Admin access required"));
    const response = await PATCH(request(valid));
    expect(response.status).toBe(403);
    privateResponse(response);
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it("rejects invalid JSON privately with zero database operations", async () => {
    const response = await PATCH(
      new NextRequest("https://example.test/api/admin/kyc", { method: "PATCH", body: "{" })
    );
    expect(response.status).toBe(400);
    privateResponse(response);
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it("admin UI disables both actions and makes no PATCH request", () => {
    const source = readFileSync("app/admin/creator-verifications/page.tsx", "utf8");
    expect(source).toContain("Manual approval and rejection are temporarily unavailable");
    expect(source.match(/<Button\s+disabled/g)).toHaveLength(2);
    expect(source).not.toContain('method: "PATCH"');
    expect(source).not.toContain("id_doc_urls");
  });
});
