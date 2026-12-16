import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), upload: vi.fn(), bucket: vi.fn() }));
vi.mock("@/lib/supabase-browser", () => ({
  getSupabaseBrowserClient: () => ({ storage: { from: mocks.bucket } }),
}));
import { uploadFile, uploadFiles, deleteFile, extractFilePathFromUrl } from "@/lib/storage";
const id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const path = `bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/pending/${id}/source.png`;
const media = {
  uploadId: id,
  url: `/api/media/uploads/${id}`,
  type: "image",
  fileName: "a.png",
  fileSize: 4,
  mimeType: "image/png",
};
const file = { name: "a.png", size: 4, type: "image/png" } as File;
const response = (body: unknown, ok = true) => ({ ok, json: async () => body });
const ticket = () => response({ success: true, uploadId: id, path, token: "upload-only-fixture" });
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.bucket.mockReturnValue({ uploadToSignedUrl: mocks.upload });
  mocks.upload.mockResolvedValue({ error: null });
});
afterEach(() => vi.unstubAllGlobals());

describe("browser verified upload protocol (local mocks only)", () => {
  it("waits for server completion after upload-only SDK transfer and returns the full verified object", async () => {
    let finish!: (value: unknown) => void;
    mocks.fetch.mockResolvedValueOnce(ticket()).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    let resolved = false;
    const pending = uploadFile(file).then((value) => {
      resolved = true;
      return value;
    });
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(resolved).toBe(false);
    expect(mocks.bucket).toHaveBeenCalledWith("media");
    expect(mocks.upload).toHaveBeenCalledExactlyOnceWith(path, "upload-only-fixture", file, {
      contentType: "image/png",
      cacheControl: "0",
    });
    expect(mocks.fetch.mock.calls[0][0]).toBe("/api/media/uploads");
    expect(JSON.parse(mocks.fetch.mock.calls[0][1].body)).toEqual({
      fileName: "a.png",
      fileSize: 4,
      mimeType: "image/png",
    });
    expect(mocks.fetch.mock.calls[1][0]).toBe(media.url);
    expect(mocks.fetch.mock.calls[1][1].method).toBe("POST");
    finish(response({ success: true, media }));
    expect(await pending).toEqual(media);
    expect(JSON.stringify(await pending)).not.toContain("upload-only-fixture");
  });

  it.each(["provider", "completion"])(
    "does not report %s failures as upload success and cancels the pending ticket",
    async (failure) => {
      mocks.fetch.mockResolvedValueOnce(ticket());
      if (failure === "provider")
        mocks.upload.mockResolvedValueOnce({ error: { message: "failure" } });
      else mocks.fetch.mockResolvedValueOnce(response({ success: false }, false));
      mocks.fetch.mockResolvedValueOnce(response({ success: true }));
      await expect(uploadFile(file)).rejects.toThrow();
      const [url, init] = mocks.fetch.mock.calls.at(-1)!;
      expect(url).toBe(media.url);
      expect(init.method).toBe("DELETE");
    }
  );

  it("cancels already completed files after a later batch failure", async () => {
    mocks.fetch
      .mockResolvedValueOnce(ticket())
      .mockResolvedValueOnce(response({ success: true, media }))
      .mockResolvedValueOnce(response({ success: false }, false))
      .mockResolvedValueOnce(response({ success: true }));
    await expect(uploadFiles([file, file])).rejects.toThrow();
    expect(mocks.fetch.mock.calls.at(-1)?.[0]).toBe(media.url);
    expect(mocks.fetch.mock.calls.at(-1)?.[1].method).toBe("DELETE");
  });

  it("only cancels pending upload identifiers, never arbitrary paths or bearer URLs", async () => {
    expect(await deleteFile("owner/path/source.png")).toBe(false);
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(extractFilePathFromUrl(media.url)).toBe(id);
    expect(
      extractFilePathFromUrl("https://old.example/storage/v1/object/sign/media/x?token=bearer")
    ).toBeNull();
    mocks.fetch.mockResolvedValueOnce(response({ success: false }, false));
    expect(await deleteFile(id)).toBe(false);
  });
});

it("stops a batch during a late signed upload and never requests the second ticket", async () => {
  const controller = new AbortController();
  const scope = { owner: "creator-A", signal: controller.signal };
  let release!: () => void;
  mocks.upload.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve({ error: null });
      })
  );
  mocks.fetch.mockResolvedValueOnce(ticket()).mockResolvedValueOnce(response({ success: true }));
  const batch = uploadFiles([file, file], undefined, undefined, scope);
  await vi.waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(1));
  expect(mocks.fetch.mock.calls[0][1].headers["X-Expected-User-Id"]).toBe("creator-A");
  controller.abort();
  release();
  await expect(batch).rejects.toMatchObject({ name: "AbortError" });
  expect(mocks.fetch.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
    ["/api/media/uploads", "POST"],
    [media.url, "DELETE"],
  ]);
});
