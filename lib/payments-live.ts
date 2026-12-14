/**
 * Single source of truth for whether in-app money movement is actually open.
 *
 * Funding (PayRam top-up) and spending (subscribe / unlock / tip) used to be
 * gated by two independent flags. Flipping only `PAYRAM_ENABLED` lets a fan
 * deposit real USDC they can neither spend nor withdraw. Flipping only
 * `NEXT_PUBLIC_CRYPTO_TOPUP_ENABLED` opens the paywall with no funding path.
 * NEW_PAYMENTS_ENABLED is the server-side release switch. Only literal true
 * permits new hosted checkouts, and the paired flags are still required.
 * Keep rail credentials and webhook gates independent for existing orders.
 */

function isProductionEnvironment(): boolean {
  return process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production";
}

export function isTestPaymentsOverride(): boolean {
  // Production always wins, even when a test flag was accidentally retained.
  if (isProductionEnvironment()) return false;
  return (
    process.env.E2E === "1" ||
    process.env.PLAYWRIGHT_TEST_MODE === "true" ||
    process.env.NEXT_PUBLIC_TEST_MODE === "true" ||
    process.env.NODE_ENV === "development"
  );
}

export function isPayramConfigured(): boolean {
  return (
    process.env.PAYRAM_ENABLED === "true" &&
    !!process.env.PAYRAM_API_KEY &&
    !!process.env.PAYRAM_BASE_URL
  );
}

export function isCryptoTopupPublicFlagOn(): boolean {
  return process.env.NEXT_PUBLIC_CRYPTO_TOPUP_ENABLED === "true";
}

/** No test override may authorize a request to an external payment provider. */
export function isHostedCheckoutOpen(): boolean {
  return (
    process.env.NEW_PAYMENTS_ENABLED === "true" &&
    isCryptoTopupPublicFlagOn() &&
    isPayramConfigured()
  );
}

/**
 * Existing isolated suites may use synthetic balances without hosted checkout.
 * An explicit stop (or malformed value) wins even over test/dev overrides.
 */
export function arePaymentsLive(): boolean {
  const enabled = process.env.NEW_PAYMENTS_ENABLED;
  if (enabled !== undefined && enabled !== "true") return false;
  return isTestPaymentsOverride() || isHostedCheckoutOpen();
}

export function isPayramCheckoutOpen(): boolean {
  return isHostedCheckoutOpen();
}

/**
 * Fail closed at boot when the public spend flag is on without a funding rail.
 * Skipped under the test/dev override so local/CI suites are not blocked.
 */
export function unpairedPaymentFlagsError(): string | null {
  if (!isCryptoTopupPublicFlagOn()) return null;
  if (isPayramConfigured()) return null;
  return (
    "NEXT_PUBLIC_CRYPTO_TOPUP_ENABLED=true requires PAYRAM_ENABLED=true, PAYRAM_API_KEY and PAYRAM_BASE_URL. " +
    "Funding and spending must flip together — see lib/payments-live.ts."
  );
}

export function assertPairedPaymentFlags(): void {
  if (isTestPaymentsOverride()) return;
  if (!isProductionEnvironment() && (process.env.NODE_ENV === "test" || process.env.VITEST)) return;
  const message = unpairedPaymentFlagsError();
  if (message) throw new Error(message);
}
