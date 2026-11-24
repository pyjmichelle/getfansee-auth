import { afterEach, describe, expect, it, vi } from "vitest";
import { shouldUseMockData } from "@/lib/mock-data";
afterEach(() => vi.unstubAllEnvs());
describe("global demo data cannot be enabled in production", () => {
  for (const [node, vercel] of [
    ["production", undefined],
    ["production", "preview"],
    ["test", "production"],
    ["development", "production"],
  ]) {
    it.each(["true", "false", undefined])(
      `NODE_ENV=${node} VERCEL_ENV=${vercel} flag=%s`,
      (flag) => {
        vi.stubEnv("NODE_ENV", node);
        vi.stubEnv("VERCEL_ENV", vercel);
        vi.stubEnv("NEXT_PUBLIC_USE_MOCK_DATA", flag);
        expect(shouldUseMockData()).toBe(false);
      }
    );
  }
  for (const node of ["test", "development", undefined]) {
    it.each(["true", "false"])(
      `explicit nonproduction fixture NODE_ENV=${node} flag=%s`,
      (flag) => {
        vi.stubEnv("NODE_ENV", node);
        vi.stubEnv("VERCEL_ENV", "preview");
        vi.stubEnv("NEXT_PUBLIC_USE_MOCK_DATA", flag);
        expect(shouldUseMockData()).toBe(flag === "true");
      }
    );
  }
});
