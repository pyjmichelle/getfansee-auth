import { createServer } from "node:http";
import { once } from "node:events";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Analytics } from "@/lib/analytics";
import { saveCookieConsent } from "@/lib/cookie-consent";
import { captureEvent, resetAnalytics } from "@/lib/posthog";

const storage = new Map<string, string>();
beforeEach(() => {
  storage.clear();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  vi.stubEnv("NEXT_PUBLIC_TEST_MODE", "false");
  vi.stubEnv("PLAYWRIGHT_TEST_MODE", "false");
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "test-only");
});

afterEach(() => {
  resetAnalytics();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("only sends approved anonymous events to a loopback collector during consent", async () => {
  const requests: string[] = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push(JSON.stringify([req.url, req.headers, JSON.parse(body)]));
    res.end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing port");
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", "http://127.0.0.1:" + address.port);
    const calls = vi.spyOn(globalThis, "fetch");
    window.location = { href: "https://example.org/callback?code=secret#token=secret" } as Location;
    captureEvent("$pageview");
    saveCookieConsent("declined");
    Analytics.track("content_viewed");
    expect(calls).not.toHaveBeenCalled();

    saveCookieConsent("accepted");
    Analytics.identify("secret", { email: "secret@example.org" });
    Analytics.track("secret");
    Analytics.track("content_viewed", { url: window.location.href });
    captureEvent("$pageview");
    await Promise.all(calls.mock.results.map((result) => result.value));
    expect(requests).toHaveLength(2);
    expect(requests.join()).not.toContain("secret");
    expect(requests.join()).toContain("$pageview");
    const options = calls.mock.calls[0][1];
    expect(options).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer" });
    saveCookieConsent("declined");
    expect(options?.signal?.aborted).toBe(true);
    captureEvent("$pageview");
    expect(calls).toHaveBeenCalledTimes(2);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});

it("fails closed on cross-tab clearing and storage errors", () => {
  const calls = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
  saveCookieConsent("accepted");
  captureEvent("$pageview");
  storage.clear();
  window.dispatchEvent(Object.assign(new Event("storage"), { key: null }));
  expect(calls.mock.calls[0][1]?.signal?.aborted).toBe(true);
  saveCookieConsent("accepted");
  vi.spyOn(localStorage, "setItem").mockImplementationOnce(() => {
    throw new Error("Unavailable");
  });
  saveCookieConsent("declined");
  Analytics.track("content_viewed");
  expect(calls).toHaveBeenCalledTimes(1);
  saveCookieConsent("declined");
});
