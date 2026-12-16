import { UUID_RE } from "@/lib/media-contract";
// Persist only the opaque key and a fingerprint of the latest attempted submission.
// A completed submission clears its key so intentionally identical future posts are allowed.
export function submissionAttempt() {
  let current: { hash: string; key: string; owner: string } | undefined;
  return async (owner: string, body: string) => {
    const slot = "gfs:post-request:" + owner;
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
    const hash = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, "0")).join(
      ""
    );
    if (current?.owner !== owner || current.hash !== hash) {
      let key = crypto.randomUUID() as string;
      try {
        const previous = JSON.parse(sessionStorage.getItem(slot) || "null");
        if (
          previous?.hash === hash &&
          typeof previous.key === "string" &&
          UUID_RE.test(previous.key)
        )
          key = previous.key;
        sessionStorage.setItem(slot, JSON.stringify({ hash, key }));
      } catch {
        // With storage blocked the in-memory key still protects same-page retries.
      }
      current = { hash, key, owner };
    }
    const key = current.key;
    return {
      key,
      finish() {
        if (current?.key === key) current = undefined;
        try {
          if (JSON.parse(sessionStorage.getItem(slot) || "null")?.key === key)
            sessionStorage.removeItem(slot);
        } catch {
          /* storage may be blocked */
        }
      },
    };
  };
}
