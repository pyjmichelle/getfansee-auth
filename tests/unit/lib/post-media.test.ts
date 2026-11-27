import { describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  error: false,
  orders: [] as string[],
}));
vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdminClient: () => ({
    from: () => {
      const q = {
        select: () => q,
        eq: () => q,
        in: () => q,
        order: (column: string) => {
          state.orders.push(column);
          return q;
        },
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve({
            data: state.rows,
            error: state.error ? { message: "private schema error" } : null,
          }).then(resolve),
      };
      return q;
    },
  }),
}));
import { getPostMedia, getPostsMedia } from "@/lib/post-media";
describe("media server projection", () => {
  it("whitelists gateway URL without any legacy bearer, locator, preview or watermark", async () => {
    state.error = false;
    state.rows = [
      {
        id: "m",
        post_id: "p",
        media_url: "https://storage/one-year?token=SECRET",
        preview_url: "https://old/preview",
        watermarked_path: "owner/private",
        storage_bucket: "media",
        object_path: "owner/private",
        upload_id: "upload",
        media_type: "video",
        file_name: "v.mp4",
        file_size: 2,
        sort_order: 0,
        created_at: "now",
      },
    ];
    for (const media of [await getPostMedia("p"), (await getPostsMedia(["p"])).get("p")!]) {
      expect(media[0].media_url).toBe("/api/media/m");
      expect(JSON.stringify(media)).not.toMatch(/SECRET|owner\/private|one-year|preview/);
      expect(media[0].watermarked_path).toBeNull();
    }
  });
  it("requests a single sort column for each media query", async () => {
    state.error = false;
    state.rows = [];
    state.orders = [];
    await getPostMedia("p");
    await getPostsMedia(["p", "q"]);
    expect(state.orders).toEqual(["sort_order", "sort_order"]);
  });
  it("leaves unmigrated legacy media unavailable rather than reusing captured URLs", async () => {
    state.error = false;
    state.rows = [
      {
        id: "legacy",
        post_id: "p",
        media_url: "https://storage/old?token=SECRET",
        media_type: "image",
        sort_order: 0,
      },
    ];
    expect((await getPostMedia("p"))[0].media_url).toBe("");
  });
  it("throws typed outage instead of empty success on schema/read failure", async () => {
    state.error = true;
    await expect(getPostMedia("p")).rejects.toMatchObject({ status: 503 });
    await expect(getPostsMedia(["p"])).rejects.toMatchObject({ status: 503 });
  });
});
