import { NextRequest, NextResponse } from "next/server";
import { createPost, type PostVisibility } from "@/lib/posts";
import { parsePostPayload } from "@/lib/post-payload";
import { canAccessTestRoute } from "@/lib/test-route-guard";

/**
 * E2E entry uses the same completed private-upload contract as production.
 * 仅 E2E/PLAYWRIGHT_TEST_MODE 且 host 为 localhost/127.0.0.1 时启用，生产不可用。
 */
export async function POST(request: NextRequest) {
  if (!canAccessTestRoute(request)) {
    return new NextResponse("Not Found", { status: 404 });
  }

  let body;
  try {
    body = parsePostPayload(await request.json());
  } catch {
    return NextResponse.json({ error: "Completed private uploads are required" }, { status: 400 });
  }
  const { content, visibility, mediaFiles } = body;
  const result = await createPost({
    content,
    visibility: visibility as PostVisibility,
    mediaFiles,
  });

  if (result.success) {
    return NextResponse.json({ success: true, postId: result.postId });
  }
  return NextResponse.json({ success: false, error: result.error }, { status: 500 });
}
