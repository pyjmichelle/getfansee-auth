import { afterEach, expect, it, vi } from "vitest";
import { submissionAttempt } from "@/app/creator/new-post/submission";
afterEach(() => vi.unstubAllGlobals());
it("reuses an unresolved key across reload without persisting private text", async () => {
  const values = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => values.get(k),
    setItem: (k: string, v: string) => values.set(k, v),
    removeItem: (k: string) => values.delete(k),
  });
  const a = await submissionAttempt()("owner", "private text");
  expect([...values.values()].join("")).not.toContain("private text");
  const b = await submissionAttempt()("owner", "private text");
  expect(b.key).toBe(a.key);
  expect((await submissionAttempt()("other", "private text")).key).not.toBe(a.key);
  b.finish();
  expect((await submissionAttempt()("owner", "private text")).key).not.toBe(a.key);
});
it("keeps same-page retries stable with blocked storage and rotates after edits", async () => {
  vi.stubGlobal("sessionStorage", {
    getItem() {
      throw Error("blocked");
    },
  });
  const attempt = submissionAttempt();
  const [a, b] = await Promise.all([attempt("owner", "first"), attempt("owner", "first")]);
  expect(a.key).toBe(b.key);
  expect((await attempt("owner", "changed")).key).not.toBe(a.key);
});
