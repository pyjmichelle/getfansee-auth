import { getCookieConsent, subscribeConsent } from "./cookie-consent";

let session: { id: string; controller: AbortController; unsubscribe: () => void } | undefined;

export function resetAnalytics() {
  session?.controller.abort();
  session?.unsubscribe();
  session = undefined;
}

// Use only the capture endpoint. No SDK queues, automatic URL enrichment,
// persistent identifiers, session recording or remote configuration.
export function captureEvent(event: string) {
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (
    !key ||
    process.env.NEXT_PUBLIC_TEST_MODE === "true" ||
    process.env.PLAYWRIGHT_TEST_MODE === "true" ||
    process.env.NODE_ENV === "test" ||
    getCookieConsent() !== "accepted"
  )
    return;

  if (!session) {
    if (!globalThis.crypto?.randomUUID) return;
    session = {
      id: crypto.randomUUID(),
      controller: new AbortController(),
      unsubscribe: subscribeConsent(() => {
        if (getCookieConsent() !== "accepted") resetAnalytics();
      }),
    };
  }

  const host = process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://app.posthog.com";
  void fetch(host.replace(/\/+$/, "") + "/capture/", {
    method: "POST",
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal: session.controller.signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      api_key: key,
      event,
      properties: {
        distinct_id: session.id,
        $process_person_profile: false,
        $geoip_disable: true,
      },
    }),
  }).catch(() => {
    // Never retry failed or withdrawn events.
  });
}
