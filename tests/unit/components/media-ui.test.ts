import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaFile } from "@/lib/media-contract";
import type { Post } from "@/lib/types";

const harness = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  upload: vi.fn(),
  cancel: vi.fn(),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useLayoutEffect: vi.fn(),
  useState: (initial: unknown) => {
    const index = harness.cursor++;
    if (!(index in harness.slots)) harness.slots[index] = initial;
    return [
      harness.slots[index],
      (value: unknown) => {
        harness.slots[index] = typeof value === "function" ? value(harness.slots[index]) : value;
      },
    ];
  },
  useRef: (initial: unknown) => {
    const index = harness.cursor++;
    if (!(index in harness.slots)) harness.slots[index] = { current: initial };
    return harness.slots[index];
  },
}));
vi.mock("@/lib/storage", () => ({ uploadFiles: harness.upload, deleteFile: harness.cancel }));
vi.mock("@/components/ui/button", () => ({
  Button: ({ children, ...props }: Record<string, unknown>) =>
    createElement("button", props, children as ReactNode),
}));

import { MultiMediaUpload } from "@/components/multi-media-upload";
import { MediaAsset, MediaDisplay } from "@/components/media-display";
import { PostGridItem } from "@/components/post-grid-item";

type ElementProps = { children?: ReactNode; [key: string]: unknown };
function find(
  node: ReactNode,
  predicate: (node: ReactElement<ElementProps>) => boolean
): ReactElement<ElementProps> | undefined {
  if (Array.isArray(node)) return node.map((item) => find(item, predicate)).find(Boolean);
  if (!node || typeof node !== "object" || !("props" in node)) return;
  const element = node as ReactElement<ElementProps>;
  return predicate(element) ? element : find(element.props.children, predicate);
}
function renderUpload(props: Omit<Parameters<typeof MultiMediaUpload>[0], "ownerId">) {
  harness.cursor = 0;
  return MultiMediaUpload({ ...props, ownerId: "creator" });
}
const media: MediaFile = {
  uploadId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
  url: "/api/media/uploads/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
  type: "image",
  fileName: "photo.png",
  fileSize: 4,
  mimeType: "image/png",
};
const file = { type: "image/png", size: 4, name: "photo.png" } as File;
function choose(view: ReactNode, files: File[]) {
  const input = find(view, (node) => node.type === "input")!;
  return (input.props.onChange as (event: unknown) => void)({
    target: { files, value: "photo.png" },
  });
}
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
beforeEach(() => {
  harness.slots = [];
  harness.cursor = 0;
  vi.clearAllMocks();
});

describe("verified upload UI", () => {
  it("emits the full object only after completion, blocks concurrent selection, and reports busy state", async () => {
    let complete!: (files: MediaFile[]) => void;
    harness.upload.mockReturnValue(
      new Promise<MediaFile[]>((resolve) => {
        complete = resolve;
      })
    );
    const onUploadComplete = vi.fn();
    const onUploadStateChange = vi.fn();
    const props = { onUploadComplete, onUploadStateChange };
    const view = renderUpload(props);
    choose(view, [file]);
    choose(view, [file]);
    expect(harness.upload).toHaveBeenCalledTimes(1);
    expect(onUploadComplete).not.toHaveBeenCalled();
    expect(renderUpload(props).props["aria-busy"]).toBe(true);
    complete([media]);
    await tick();
    expect(onUploadComplete).toHaveBeenCalledWith([media]);
    expect(onUploadStateChange.mock.calls).toEqual([[true], [false]]);
    const remove = find(
      renderUpload(props),
      (node) => node.props["aria-label"] === "Remove photo.png"
    )!;
    harness.cancel.mockResolvedValueOnce(false);
    await (remove.props.onClick as () => Promise<void>)();
    await tick();
    expect(harness.cancel).toHaveBeenCalledWith(media.uploadId);
    expect(onUploadComplete).toHaveBeenCalledTimes(1);
    expect(
      find(renderUpload(props), (node) => node.props.role === "alert")?.props.children
    ).toContain("still in your draft");
    harness.cancel.mockResolvedValueOnce(true);
    const retry = find(
      renderUpload(props),
      (node) => node.props["aria-label"] === "Remove photo.png"
    )!;
    await (retry.props.onClick as () => Promise<void>)();
    await tick();
    expect(onUploadComplete).toHaveBeenLastCalledWith([]);
  });

  it("rejects oversize images and files beyond the remaining attachment count before uploading", () => {
    const props = { onUploadComplete: vi.fn(), onUploadError: vi.fn(), maxFiles: 1 };
    choose(renderUpload(props), [{ ...file, size: 20 * 1024 * 1024 + 1 } as File]);
    expect(props.onUploadError).toHaveBeenCalledWith("File too large (max 20 MiB)");
    choose(renderUpload(props), [file, file]);
    expect(harness.upload).not.toHaveBeenCalled();
    expect(props.onUploadError).toHaveBeenLastCalledWith(
      expect.stringContaining("up to 1 new files")
    );
  });

  it("keeps failed uploads out of the draft and allows another attempt", async () => {
    harness.upload.mockRejectedValueOnce(new Error("private internal detail"));
    const props = { onUploadComplete: vi.fn(), onUploadError: vi.fn() };
    choose(renderUpload(props), [file]);
    await tick();
    expect(props.onUploadComplete).not.toHaveBeenCalled();
    expect(props.onUploadError).toHaveBeenCalledWith(expect.stringContaining("Upload failed"));
    expect(props.onUploadError).not.toHaveBeenCalledWith(
      expect.stringContaining("private internal")
    );
    harness.upload.mockResolvedValueOnce([media]);
    choose(renderUpload(props), [file]);
    await tick();
    expect(props.onUploadComplete).toHaveBeenCalledWith([media]);
  });
});

describe("private gateway rendering", () => {
  it("never renders locked media bytes, legacy URLs, or placeholder photos", () => {
    const post = {
      id: "post",
      visibility: "ppv",
      price_cents: 100,
      media_url: "https://old.example/token",
      media: [{ id: "id", media_type: "image", media_url: media.url }],
    } as Post;
    const locked = renderToStaticMarkup(
      createElement(MediaDisplay, { post, canView: false, isCreator: false })
    );
    expect(locked).not.toContain("<img");
    expect(locked).not.toContain(media.url);
    const empty = renderToStaticMarkup(
      createElement(MediaDisplay, { post: { ...post, media: [] }, canView: true, isCreator: false })
    );
    expect(empty).toContain("No media available");
    expect(empty).not.toContain("<img");
    const legacy = renderToStaticMarkup(
      createElement(MediaAsset, { src: "https://old.example/token", type: "image", alt: "old" })
    );
    expect(legacy).toContain("Media unavailable");
    expect(legacy).not.toContain("old.example");
    const grid = renderToStaticMarkup(
      createElement(PostGridItem, { post: { ...post, visibility: "free", media: [] } })
    );
    expect(grid).not.toContain("old.example");
  });

  it("shows a generic failure then retries the same authenticated URL without token refresh", () => {
    harness.cursor = 0;
    const initial = MediaAsset({ src: media.url, type: "image", alt: "photo" });
    const image = find(initial, (node) => node.type === "img")!;
    expect(image.props.src).toBe(media.url);
    (image.props.onError as () => void)();
    harness.cursor = 0;
    const failure = MediaAsset({ src: media.url, type: "image", alt: "photo" });
    const retry = find(failure, (node) => node.props.children === "Retry media")!;
    (retry.props.onClick as () => void)();
    harness.cursor = 0;
    const recovered = MediaAsset({ src: media.url, type: "image", alt: "photo" });
    const recoveredImage = find(recovered, (node) => node.type === "img")!;
    expect(recoveredImage.props.src).toBe(media.url);
    expect(recoveredImage.key).not.toBe(image.key);
  });

  it("resets a failed resource when src changes and ignores late events from the previous src", () => {
    harness.cursor = 0;
    const first = MediaAsset({ src: media.url, type: "image", alt: "first", interactive: false });
    const oldImage = find(first, (node) => node.type === "img")!;
    (oldImage.props.onError as () => void)();
    harness.cursor = 0;
    const failed = MediaAsset({ src: media.url, type: "image", alt: "first", interactive: false });
    expect(find(failed, (node) => node.type === "img")).toBeUndefined();

    const nextUrl = "/api/media/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
    harness.cursor = 0;
    const next = MediaAsset({ src: nextUrl, type: "image", alt: "next", interactive: false });
    const nextImage = find(next, (node) => node.type === "img")!;
    expect(nextImage.props.src).toBe(nextUrl);
    (nextImage.props.onLoad as () => void)();
    (oldImage.props.onError as () => void)();
    harness.cursor = 0;
    const loaded = MediaAsset({ src: nextUrl, type: "image", alt: "next", interactive: false });
    expect(find(loaded, (node) => node.type === "img")?.props.src).toBe(nextUrl);
    expect(loaded.props["aria-busy"]).toBe(false);
  });
});
