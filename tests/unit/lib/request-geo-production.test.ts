import { afterEach, describe, expect, it, vi } from "vitest";
import { getRequestGeo, getRequestJurisdiction } from "@/lib/compliance/request-geo";

const identities = [
  ["production", undefined],
  ["production", "preview"],
  ["test", "production"],
  ["development", "production"],
  [undefined, "production"],
] as const;
const flags = Array.from({ length: 8 }, (_, mask) => ({
  E2E: mask & 1 ? "1" : undefined,
  PLAYWRIGHT_TEST_MODE: mask & 2 ? "true" : undefined,
  NEXT_PUBLIC_TEST_MODE: mask & 4 ? "true" : undefined,
}));
function configure(node: string | undefined, vercel: string | undefined, values = flags[0]) {
  vi.stubEnv("NODE_ENV", node);
  vi.stubEnv("VERCEL_ENV", vercel);
  for (const [key, value] of Object.entries(values)) vi.stubEnv(key, value);
}
function requestHeaders(country = "IR", region = "") {
  return new Headers({
    "x-vercel-ip-country": country,
    "x-vercel-ip-country-region": region,
    "x-gfs-test-country": "US",
    "x-gfs-test-region": "CA",
  });
}
afterEach(() => vi.unstubAllEnvs());

describe("production geography ignores test flags and caller overrides", () => {
  for (const [node, vercel] of identities) {
    it.each(flags)(`NODE_ENV=${node} VERCEL_ENV=${vercel} flags=%j`, (values) => {
      configure(node, vercel, values);
      expect(getRequestGeo(requestHeaders())).toEqual({ country: "IR", region: null });
      expect(getRequestJurisdiction(requestHeaders()).tier).toBe("blocked");
      expect(getRequestGeo(requestHeaders("US", "US-TN"))).toEqual({ country: "US", region: "TN" });
      expect(getRequestJurisdiction(requestHeaders("US", "US-TN")).tier).toBe("blocked");
    });
  }
  it("does not invent a country when only a production test header exists", () => {
    configure("production", undefined, flags[7]);
    expect(getRequestGeo(new Headers({ "x-gfs-test-country": "US" }))).toEqual({
      country: null,
      region: null,
    });
  });
});

describe("nonproduction explicit geo fixtures retain existing behavior", () => {
  it.each(flags.slice(1))("allows an explicit test configuration %j", (values) => {
    configure("test", "preview", values);
    expect(getRequestGeo(requestHeaders())).toEqual({ country: "US", region: "CA" });
  });
  it("allows local development without test flags", () => {
    configure("development", undefined);
    expect(getRequestGeo(requestHeaders())).toEqual({ country: "US", region: "CA" });
  });
  it("does not enable overrides solely because NODE_ENV=test", () => {
    configure("test", "preview");
    expect(getRequestGeo(requestHeaders())).toEqual({ country: "IR", region: null });
  });
  it("falls back to actual geo when an enabled fixture header is empty", () => {
    configure("development", undefined);
    const headers = requestHeaders();
    headers.set("x-gfs-test-country", "  ");
    expect(getRequestGeo(headers)).toEqual({ country: "IR", region: null });
  });
});
