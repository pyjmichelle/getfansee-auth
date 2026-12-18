import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/posts/creator/route";
import { loadLibrary, readLibraryCursor } from "@/lib/creator-library";
const list = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth-server", () => ({ getCurrentUser: async () => ({ id: "creator" }) }));
vi.mock("@/lib/posts", () => ({
  listCreatorPosts: list,
  CreatorEligibilityLookupError: class extends Error {},
}));
const id = "11111111-1111-4111-8111-111111111111";
const created = "2026-12-01T00:00:00.123456+00:00";
const cursor = created + "|" + id;
const url = "http://localhost/api/posts/creator?paged=1";
const post = { id, created_at: created, creator_id: "creator" };
beforeEach(() => list.mockReset());
afterEach(() => vi.unstubAllGlobals());
it("uses a one-row lookahead and preserves sub-millisecond precision", async () => {
  list
    .mockResolvedValueOnce([...Array(24).fill(post), { ...post, id: "extra" }])
    .mockResolvedValueOnce([post]);
  const first = await GET(new Request(url));
  expect(first.headers.get("Cache-Control")).toContain("no-store");
  const body = await first.json();
  expect(body.posts).toHaveLength(24);
  expect(body.nextCursor).toBe(cursor);
  const last = await GET(new Request(url + "&cursor=" + encodeURIComponent(cursor)));
  expect(list).toHaveBeenLastCalledWith("creator", undefined, { cursor: { created, id } });
  expect(await last.json()).toMatchObject({ nextCursor: null, posts: [post] });
});
it("accepts leap day while rejecting impossible dates", () => {
  expect(readLibraryCursor("2024-02-29T00:00:00Z|" + id)).not.toBeNull();
  expect(readLibraryCursor("2026-02-29T00:00:00Z|" + id)).toBeNull();
  expect(readLibraryCursor("2026-02-31T00:00:00Z|" + id)).toBeNull();
  expect(readLibraryCursor("2026-01-01T24:00:00Z|" + id)).toBeNull();
});
it.each([
  "",
  created + "|bad",
  cursor + "|other",
  "2026-99-90T00:00:00Z|" + id,
  "x,creator_id.neq.owner|" + id,
])("rejects malformed pagination %s before querying", async (value) => {
  expect(readLibraryCursor(value)).toBeNull();
  expect((await GET(new Request(url + "&cursor=" + encodeURIComponent(value)))).status).toBe(400);
  expect(list).not.toHaveBeenCalled();
});
it("rejects stale owner and repeated parameters", async () => {
  expect((await GET(new Request(url, { headers: { "X-Expected-User-Id": "stale" } }))).status).toBe(
    409
  );
  expect((await GET(new Request(url + "&paged=1"))).status).toBe(400);
  expect(list).not.toHaveBeenCalled();
});
it("preserves the legacy call", async () => {
  list.mockResolvedValue([post]);
  expect(await (await GET()).json()).toEqual({ success: true, posts: [post] });
});
it("stops a cycle and refuses wrong-owner content", async () => {
  const fetch = vi
    .fn()
    .mockImplementation(async () =>
      Response.json({ success: true, posts: [post], nextCursor: cursor })
    );
  vi.stubGlobal("fetch", fetch);
  const pages = loadLibrary("creator", new AbortController().signal);
  await pages.next();
  await expect(pages.next()).rejects.toThrow("Invalid next page");
  await expect(loadLibrary("other", new AbortController().signal).next()).rejects.toThrow(
    "Invalid library owner"
  );
});
it("does not load subsequent pages after cancellation", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(Response.json({ success: true, posts: [post], nextCursor: cursor }));
  vi.stubGlobal("fetch", fetch);
  const controller = new AbortController();
  const pages = loadLibrary("creator", controller.signal);
  await pages.next();
  controller.abort();
  await expect(pages.next()).rejects.toMatchObject({ name: "AbortError" });
  expect(fetch).toHaveBeenCalledTimes(1);
});
