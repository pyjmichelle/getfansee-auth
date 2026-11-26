import { privateMediaJson } from "@/lib/media-response";
import { HttpError } from "@/lib/http-errors";
import { mediaError } from "@/lib/media-response";
import { NextResponse } from "next/server";
import { CreatorEligibilityLookupError, listCreatorPosts } from "@/lib/posts";
import { getCurrentUser } from "@/lib/auth-server";

export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return privateMediaJson({ error: "Unauthorized" }, { status: 401 });
    }

    const posts = await listCreatorPosts(user.id);

    return privateMediaJson({ success: true, posts });
  } catch (err: unknown) {
    if (err instanceof HttpError) return mediaError(err);
    if (err instanceof CreatorEligibilityLookupError) {
      return privateMediaJson(
        { success: false, error: "Service temporarily unavailable" },
        { status: 503 }
      );
    }
    console.error("[api] creator posts error:", err);
    const message = err instanceof Error ? err.message : "Internal server error";
    return privateMediaJson({ error: message }, { status: 500 });
  }
}
