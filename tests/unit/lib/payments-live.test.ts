import { afterEach, describe, expect, it } from "vitest";
import {
  arePaymentsLive,
  assertPairedPaymentFlags,
  isTestPaymentsOverride,
  isPayramCheckoutOpen,
  isPayramConfigured,
  unpairedPaymentFlagsError,
} from "@/lib/payments-live";

const KEYS = [
  "NEW_PAYMENTS_ENABLED",
  "E2E",
  "PLAYWRIGHT_TEST_MODE",
  "NEXT_PUBLIC_TEST_MODE",
  "NODE_ENV",
  "VERCEL_ENV",
  "VITEST",
  "NEXT_PUBLIC_CRYPTO_TOPUP_ENABLED",
  "PAYRAM_ENABLED",
  "PAYRAM_API_KEY",
  "PAYRAM_BASE_URL",
] as const;

const snapshot = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));

function resetEnv() {
  for (const key of KEYS) {
    if (snapshot[key] === undefined) delete process.env[key];
    else process.env[key] = snapshot[key];
  }
}

function productionFlags() {
  delete process.env.NEW_PAYMENTS_ENABLED;
  process.env.NODE_ENV = "production";
  delete process.env.VERCEL_ENV;
  delete process.env.E2E;
  delete process.env.PLAYWRIGHT_TEST_MODE;
  delete process.env.NEXT_PUBLIC_TEST_MODE;
}

describe("arePaymentsLive", () => {
  afterEach(resetEnv);

  it("opens under the local/dev override without PayRam", () => {
    productionFlags();
    process.env.NODE_ENV = "development";
    delete process.env.NEXT_PUBLIC_CRYPTO_TOPUP_ENABLED;
    delete process.env.PAYRAM_ENABLED;
    expect(arePaymentsLive()).toBe(true);
  });

  it("stays closed in production when only the public flag is on", () => {
    productionFlags();
    process.env.NEW_PAYMENTS_ENABLED = "true";
    process.env.NEXT_PUBLIC_CRYPTO_TOPUP_ENABLED = "true";
    delete process.env.PAYRAM_ENABLED;
    delete process.env.PAYRAM_API_KEY;
    delete process.env.PAYRAM_BASE_URL;
    expect(isPayramConfigured()).toBe(false);
    expect(arePaymentsLive()).toBe(false);
    expect(isPayramCheckoutOpen()).toBe(false);
  });

  it("stays closed in production when only PayRam is configured", () => {
    productionFlags();
    process.env.NEW_PAYMENTS_ENABLED = "true";
    process.env.NEXT_PUBLIC_CRYPTO_TOPUP_ENABLED = "false";
    process.env.PAYRAM_ENABLED = "true";
    process.env.PAYRAM_API_KEY = "key";
    process.env.PAYRAM_BASE_URL = "https://pay.example.com";
    expect(isPayramConfigured()).toBe(true);
    expect(arePaymentsLive()).toBe(false);
    expect(isPayramCheckoutOpen()).toBe(false);
  });

  it("requires server opt-in even when both production flags are on", () => {
    productionFlags();
    process.env.NEXT_PUBLIC_CRYPTO_TOPUP_ENABLED = "true";
    process.env.PAYRAM_ENABLED = "true";
    process.env.PAYRAM_API_KEY = "key";
    process.env.PAYRAM_BASE_URL = "https://pay.example.com";
    expect(arePaymentsLive()).toBe(false);
    expect(isPayramCheckoutOpen()).toBe(false);
    process.env.NEW_PAYMENTS_ENABLED = "true";
    expect(arePaymentsLive()).toBe(true);
    expect(isPayramCheckoutOpen()).toBe(true);
  });

  it("refuses a split production config at boot", () => {
    productionFlags();
    process.env.NEXT_PUBLIC_CRYPTO_TOPUP_ENABLED = "true";
    delete process.env.PAYRAM_ENABLED;
    expect(unpairedPaymentFlagsError()).toMatch(/PAYRAM_ENABLED/);
  });
});

const PRODUCTION_ENVIRONMENTS = [
  ["production", "preview"],
  ["production", "production"],
  ["development", "production"],
  ["test", "production"],
] as const;

const TEST_FLAGS = ["E2E", "PLAYWRIGHT_TEST_MODE", "NEXT_PUBLIC_TEST_MODE"] as const;

function configurePayram() {
  process.env.PAYRAM_ENABLED = "true";
  process.env.PAYRAM_API_KEY = "isolated-test-key";
  process.env.PAYRAM_BASE_URL = "https://pay.example.com";
}

describe.each(PRODUCTION_ENVIRONMENTS)("production payment boundary (%s/%s)", (node, vercel) => {
  afterEach(resetEnv);

  function configureProduction() {
    productionFlags();
    process.env.NODE_ENV = node;
    process.env.VERCEL_ENV = vercel;
    delete process.env.NEXT_PUBLIC_CRYPTO_TOPUP_ENABLED;
    delete process.env.PAYRAM_ENABLED;
    delete process.env.PAYRAM_API_KEY;
    delete process.env.PAYRAM_BASE_URL;
  }

  it.each(TEST_FLAGS)("does not allow %s to open funding or spending", (flag) => {
    configureProduction();
    process.env[flag] = flag === "E2E" ? "1" : "true";
    expect(isTestPaymentsOverride()).toBe(false);
    expect(arePaymentsLive()).toBe(false);
    expect(isPayramCheckoutOpen()).toBe(false);
  });

  it("requires every real payment flag even when all test overrides are set", () => {
    configureProduction();
    process.env.E2E = "1";
    process.env.PLAYWRIGHT_TEST_MODE = "true";
    process.env.NEXT_PUBLIC_TEST_MODE = "true";
    configurePayram();
    expect(arePaymentsLive()).toBe(false);
    expect(isPayramCheckoutOpen()).toBe(false);
    process.env.NEXT_PUBLIC_CRYPTO_TOPUP_ENABLED = "true";
    expect(arePaymentsLive()).toBe(false);
    expect(isPayramCheckoutOpen()).toBe(false);
    process.env.NEW_PAYMENTS_ENABLED = "true";
    expect(arePaymentsLive()).toBe(true);
    expect(isPayramCheckoutOpen()).toBe(true);
    for (const key of ["PAYRAM_ENABLED", "PAYRAM_API_KEY", "PAYRAM_BASE_URL"] as const) {
      const value = process.env[key];
      delete process.env[key];
      expect(arePaymentsLive()).toBe(false);
      expect(isPayramCheckoutOpen()).toBe(false);
      process.env[key] = value;
    }
  });

  it("rejects split real flags at boot despite test flags and VITEST", () => {
    configureProduction();
    process.env.NEXT_PUBLIC_CRYPTO_TOPUP_ENABLED = "true";
    process.env.E2E = "1";
    process.env.PLAYWRIGHT_TEST_MODE = "true";
    process.env.NEXT_PUBLIC_TEST_MODE = "true";
    process.env.VITEST = "true";
    expect(() => assertPairedPaymentFlags()).toThrow(/PAYRAM_ENABLED/);
  });
});

describe("nonproduction payment overrides", () => {
  afterEach(resetEnv);

  it.each(TEST_FLAGS)("retains %s for isolated tests", (flag) => {
    productionFlags();
    process.env.NODE_ENV = "test";
    process.env.VERCEL_ENV = "preview";
    process.env[flag] = flag === "E2E" ? "1" : "true";
    delete process.env.NEXT_PUBLIC_CRYPTO_TOPUP_ENABLED;
    delete process.env.PAYRAM_ENABLED;
    expect(isTestPaymentsOverride()).toBe(true);
    expect(arePaymentsLive()).toBe(true);
    expect(isPayramCheckoutOpen()).toBe(false);
    expect(() => assertPairedPaymentFlags()).not.toThrow();
  });

  it("preserves an isolated test runner's boot exception without opening payments", () => {
    productionFlags();
    process.env.NODE_ENV = "test";
    process.env.VITEST = "true";
    process.env.NEXT_PUBLIC_CRYPTO_TOPUP_ENABLED = "true";
    delete process.env.PAYRAM_ENABLED;
    expect(isTestPaymentsOverride()).toBe(false);
    expect(arePaymentsLive()).toBe(false);
    expect(() => assertPairedPaymentFlags()).not.toThrow();
  });
});
