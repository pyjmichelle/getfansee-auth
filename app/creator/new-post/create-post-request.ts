import type { MediaFile } from "@/lib/media-contract";
import type { parsePostPayload } from "@/lib/post-payload";
import type { PostVisibility } from "@/lib/types";

export function createPostRequest(
  form: {
    title: string;
    content: string;
    visibility: PostVisibility;
    price: string;
    preview_enabled: boolean;
    watermark_enabled: boolean;
  },
  mediaFiles: MediaFile[]
): ReturnType<typeof parsePostPayload> {
  return {
    title: form.title.trim() || undefined,
    content: form.content.trim(),
    mediaFiles: mediaFiles.length ? mediaFiles : undefined,
    visibility: form.visibility,
    priceCents: form.visibility === "ppv" ? Math.round(parseFloat(form.price) * 100) : undefined,
    previewEnabled: form.preview_enabled,
    watermarkEnabled: form.watermark_enabled,
  };
}
