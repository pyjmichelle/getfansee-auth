import { HttpError } from "@/lib/http-errors";
import { mediaError } from "@/lib/media-server";
import { NextResponse } from "next/server";
import { CreatorEligibilityLookupError, listCreatorPosts } from "@/lib/posts";
import { getCurrentUser } from "@/lib/auth-server";

export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const posts = await listCreatorPosts(user.id);

    return NextResponse.json({ success: true, posts });
  } catch (err: unknown) {
    if (err instanceof HttpError) return mediaError(err);
    if (err instanceof CreatorEligibilityLookupError) {
      return NextResponse.json(
        { success: false, error: "Service temporarily unavailable" },
        { status: 503 }
      );
    }
    console.error("[api] creator posts error:", err);
    const message = err instanceof Error ? err.message : "Internal server error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
