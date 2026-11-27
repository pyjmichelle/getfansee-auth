import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const state = vi.hoisted(() => ({
  tier: "blocked",
  requireAssurance: false,
  satisfied: false,
  updateSession: vi.fn(),
}));
vi.mock("@/lib/supabase/middleware", () => ({ updateSession: state.updateSession }));
vi.mock("@/lib/compliance/request-geo", () => ({
  getRequestJurisdiction: () => ({ tier: state.tier, blockReason: "restricted" }),
}));
vi.mock("@/lib/compliance/jurisdictions", () => ({
  requiresVerifiedAssurance: () => state.requireAssurance,
}));
vi.mock("@/lib/compliance/assurance-token", () => ({
  AGE_ASSURANCE_COOKIE: "unit-assurance",
  getAssuranceSecret: () => "unit-assurance-secret",
  verifyAssuranceToken: async () => (state.satisfied ? { m: "document" } : null),
  methodSatisfiesJurisdiction: () => state.satisfied,
}));

import { middleware } from "@/middleware";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("AGE_ASSURANCE_ENABLED", "true");
  state.tier = "blocked";
  state.requireAssurance = false;
  state.satisfied = false;
});
afterEach(() => vi.unstubAllEnvs());

function expectPrivate(response: NextResponse) {
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("vary")).toBe("Cookie");
}

describe("media API middleware refusals", () => {
  it("refuses blocked-region media before session work with an uncacheable JSON response", async () => {
    const response = await middleware(new NextRequest("http://localhost/api/media/example"));
    expect(response.status).toBe(451);
    expectPrivate(response);
    expect(await response.json()).toMatchObject({ error: "Not available in your region" });
    expect(state.updateSession).not.toHaveBeenCalled();
  });

  it("keeps unsatisfied assurance failures private across cookie and user changes", async () => {
    state.tier = "B";
    state.requireAssurance = true;
    const response = await middleware(
      new NextRequest("http://localhost/api/media/uploads/example")
    );
    expect(response.status).toBe(403);
    expectPrivate(response);
    expect(await response.json()).toMatchObject({ error: "Age verification required" });
    expect(state.updateSession).not.toHaveBeenCalled();
  });

  it("preserves the normal session response when assurance is satisfied", async () => {
    state.tier = "B";
    state.requireAssurance = true;
    state.satisfied = true;
    const refreshed = NextResponse.next();
    refreshed.cookies.set("unit-session", "rotated");
    state.updateSession.mockResolvedValue({ user: null, response: refreshed, supabase: {} });
    const response = await middleware(new NextRequest("http://localhost/api/media/example"));
    expect(response).toBe(refreshed);
    expect(response.cookies.get("unit-session")?.value).toBe("rotated");
    expect(state.updateSession).toHaveBeenCalledOnce();
  });

  it("preserves the blocked-page redirect instead of converting navigation into API JSON", async () => {
    const response = await middleware(new NextRequest("http://localhost/home"));
    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location")!).pathname).toBe("/blocked");
    expect(state.updateSession).not.toHaveBeenCalled();
  });
});
