import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn(), fetch: vi.fn() }));
vi.mock("@/lib/env", () => ({
  env: { DIDIT_API_KEY: "test-api-key", DIDIT_WORKFLOW_ID: "test-workflow" },
}));
vi.mock("@/lib/logger", () => ({ logger: { error: mocks.error, info: mocks.info } }));

import { createDiditSession, getDiditSessionDecision } from "@/lib/kyc/didit-client";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
});
afterEach(() => vi.unstubAllGlobals());

describe("Didit error privacy", () => {
  it.each(["create", "decision"])("redacts the %s provider response body", async (operation) => {
    const sensitiveBody = JSON.stringify({
      name: "Synthetic Identity Name",
      document_number: "SYNTHETIC-DOCUMENT-123",
      session_token: "synthetic-private-token",
      verification_url: "https://provider.test/synthetic-private-url",
    });
    const response = new Response(sensitiveBody, { status: 502 });
    const readBody = vi.spyOn(response, "text");
    mocks.fetch.mockResolvedValue(response);

    const request =
      operation === "create"
        ? createDiditSession({ vendorData: "user", callbackUrl: "https://example.test/callback" })
        : getDiditSessionDecision("session");
    const error = await request.catch((failure: unknown) => failure);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/^Didit API error \(502\): Failed to /);
    expect(readBody).not.toHaveBeenCalled();
    expect(mocks.error).toHaveBeenCalledTimes(1);
    const [message, loggedError, context] = mocks.error.mock.calls[0];
    expect((loggedError as Error).message).toBe("Didit request failed");
    expect(context.status).toBe("502");
    const exposed = JSON.stringify({
      message,
      error: (error as Error).message,
      loggedError: (loggedError as Error).message,
      context,
    });
    for (const value of Object.values(JSON.parse(sensitiveBody))) {
      expect(exposed).not.toContain(value);
    }
  });
});
