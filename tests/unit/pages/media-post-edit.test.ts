import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaFile } from "@/lib/media-contract";

const harness = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  effect: null as (() => void) | null,
  fetch: vi.fn(),
  push: vi.fn(),
  success: vi.fn(),
  cancel: vi.fn(),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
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
  useEffect: (effect: () => void) => {
    harness.effect = effect;
  },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: harness.push }),
  useParams: () => ({ id: "post-id" }),
}));
vi.mock("@/contexts/auth-context", () => ({
  useAuth: () => ({
    authenticated: true,
    user: { id: "creator-id" },
    profile: { role: "creator", display_name: "Creator" },
  }),
}));
vi.mock("@/components/page-shell", () => ({
  PageShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/multi-media-upload", () => ({ MultiMediaUpload: () => null }));
vi.mock("@/components/media-display", () => ({ MediaAsset: () => null }));
vi.mock("@/lib/storage", () => ({ deleteFile: harness.cancel }));
vi.mock("sonner", () => ({ toast: { success: harness.success, error: vi.fn() } }));

import EditPostPage from "@/app/creator/studio/post/edit/[id]/page";
import { MultiMediaUpload } from "@/components/multi-media-upload";

type Props = { children?: ReactNode; [key: string]: unknown };
function find(
  node: ReactNode,
  predicate: (node: ReactElement<Props>) => boolean
): ReactElement<Props> | undefined {
  if (Array.isArray(node)) return node.map((item) => find(item, predicate)).find(Boolean);
  if (!node || typeof node !== "object" || !("props" in node)) return;
  const element = node as ReactElement<Props>;
  return predicate(element) ? element : find(element.props.children, predicate);
}
const render = () => {
  harness.cursor = 0;
  return EditPostPage();
};
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const attached = {
  id: "attached",
  media_url: "/api/media/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
  media_type: "image",
  file_name: "existing.png",
};
const pending: MediaFile = {
  uploadId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
  url: "/api/media/uploads/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
  type: "video",
  fileName: "new.mov",
  fileSize: 4,
  mimeType: "video/quicktime",
};
async function load(media = [attached]) {
  harness.fetch.mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      post: {
        id: "post-id",
        creator_id: "creator-id",
        title: "Title",
        content: "Content",
        visibility: "ppv",
        price_cents: 100,
        review_status: "approved",
        media,
      },
    }),
  });
  render();
  harness.effect?.();
  await tick();
  return render();
}
async function submit(view: ReactNode) {
  const form = find(view, (node) => node.type === "form")!;
  await (form.props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault: vi.fn() });
}
beforeEach(() => {
  harness.slots = [];
  harness.cursor = 0;
  harness.effect = null;
  vi.clearAllMocks();
  vi.stubGlobal("fetch", harness.fetch);
});
afterEach(() => vi.unstubAllGlobals());

describe("append-only edit contract", () => {
  it("renders existing attachments as read-only, counts them toward the limit, and warns of re-review", async () => {
    const view = await load();
    const uploader = find(view, (node) => node.type === MultiMediaUpload)!;
    expect(uploader.props.maxFiles).toBe(9);
    const html = renderToStaticMarkup(view);
    expect(html).toContain("read-only");
    expect(html).toContain("Removing or reordering attached media is not supported");
    expect(html).toContain("hidden from fans until approved again");
    expect(html).not.toContain("Remove existing.png");
  });

  it("submits only editable text plus the complete NEW upload object", async () => {
    let view = await load();
    const uploader = find(view, (node) => node.type === MultiMediaUpload)!;
    (uploader.props.onUploadComplete as (files: MediaFile[]) => void)([pending]);
    view = render();
    harness.fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, post: { review_status: "pending" } }),
    });
    await submit(view);
    const [url, options] = harness.fetch.mock.calls[1];
    expect(url).toBe("/api/posts/post-id");
    expect(options.method).toBe("PUT");
    expect(JSON.parse(options.body)).toEqual({
      title: "Title",
      content: "Content",
      mediaFiles: [pending],
    });
    expect(options.body).not.toContain("attached");
    expect(harness.success).toHaveBeenCalledWith("Changes saved and submitted for review.");
  });

  it("preserves attachments for a text-only save and permits clearing an existing title", async () => {
    let view = await load();
    const title = find(view, (node) => node.props.id === "title")!;
    (title.props.onChange as (event: unknown) => void)({ target: { value: "" } });
    view = render();
    harness.fetch.mockResolvedValueOnce({ ok: false, json: async () => ({ success: false }) });
    await submit(view);
    expect(JSON.parse(harness.fetch.mock.calls[1][1].body)).toEqual({
      title: "",
      content: "Content",
    });
    expect(harness.success).not.toHaveBeenCalled();
  });

  it("blocks submit while an upload or cancellation is in progress", async () => {
    let view = await load();
    const uploader = find(view, (node) => node.type === MultiMediaUpload)!;
    (uploader.props.onUploadStateChange as (busy: boolean) => void)(true);
    view = render();
    await submit(view);
    expect(harness.fetch).toHaveBeenCalledTimes(1);
    expect(find(view, (node) => node.props.type === "submit")?.props.disabled).toBe(true);
  });

  it("rejects editing a post owned by someone else before rendering its controls", async () => {
    harness.fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ post: { creator_id: "other" } }),
    });
    render();
    harness.effect?.();
    await tick();
    const html = renderToStaticMarkup(render());
    expect(html).toContain("Not authorized to edit this post");
    expect(html).not.toContain("Save Changes");
  });

  it("does not open an empty editor for an owner whose paid projection is locked", async () => {
    harness.fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        canView: false,
        post: {
          id: "post-id",
          creator_id: "creator-id",
          visibility: "ppv",
          content: "",
          is_locked: true,
          media: [],
        },
      }),
    });
    render();
    harness.effect?.();
    await tick();
    const view = render();
    const html = renderToStaticMarkup(view);
    expect(html).toContain("Verification is required to edit this paid content.");
    expect(html).toContain('aria-label="Post editing unavailable"');
    expect(html).not.toContain("Save Changes");
    expect(find(view, (node) => node.type === "form")).toBeUndefined();
    expect(harness.fetch).toHaveBeenCalledOnce();
  });
});
