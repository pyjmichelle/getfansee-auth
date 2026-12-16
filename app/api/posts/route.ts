import { privateMediaJson } from "@/lib/media-response";
import { NextRequest } from "next/server";
import { mediaError, requireMediaViewer, PRIVATE_MEDIA_HEADERS } from "@/lib/media-server";
import { createPost } from "@/lib/posts";

import { UUID_RE } from "@/lib/media-contract";
import { parsePostPayload } from "@/lib/post-payload";

export async function POST(request: NextRequest) {
  try {
    // 路由层显式鉴权，避免仅依赖下层隐式校验
    const viewer = await requireMediaViewer(request, true);
    const expected = request.headers.get("X-Expected-User-Id");
    if (expected !== null && expected !== viewer.user.id)
      return privateMediaJson(
        { success: false, error: "Account changed. Reload before posting." },
        { status: 409 }
      );
    const requestId = request.headers.get("Idempotency-Key");
    if (requestId !== null && !UUID_RE.test(requestId))
      return privateMediaJson({ success: false, error: "Invalid submission key" }, { status: 400 });

    const body = parsePostPayload(await request.json());
    const { title, content, mediaFiles, visibility, priceCents, previewEnabled, watermarkEnabled } =
      body;

    const result = await createPost({
      requestId: requestId ?? undefined,
      expectedOwner: viewer.user.id,
      title,
      content,
      mediaFiles,
      visibility,
      price_cents: priceCents,
      preview_enabled: previewEnabled,
      watermark_enabled: watermarkEnabled,
    });

    if (result.success) {
      return privateMediaJson(
        { success: true, postId: result.postId },
        { headers: PRIVATE_MEDIA_HEADERS }
      );
    } else {
      if (result.details?.code === "GF409")
        return privateMediaJson(
          { success: false, error: "Submission conflict. Check your content library." },
          { status: 409 }
        );
      console.error("[api/posts] createPost failed:", result.error);
      if (result.details) {
        console.error("[api/posts] Error details:", JSON.stringify(result.details, null, 2));
      }
      // Do not forward internal details (may contain DB role / schema info) to client
      return privateMediaJson(
        { success: false, error: "Post could not be saved" },
        { status: 503, headers: PRIVATE_MEDIA_HEADERS }
      );
    }
  } catch (err: unknown) {
    return mediaError(err);
  }
}
