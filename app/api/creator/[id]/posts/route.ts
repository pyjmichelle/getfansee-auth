import { privateMediaJson } from "@/lib/media-response";
import { HttpError } from "@/lib/http-errors";
import { mediaError } from "@/lib/media-response";
import { NextRequest, NextResponse } from "next/server";
import { CreatorEligibilityLookupError, listCreatorPosts } from "@/lib/posts";
import { getCurrentUser } from "@/lib/auth-server";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return privateMediaJson({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;
    const creatorId = id;

    const posts = await listCreatorPosts(creatorId);

    // Use the same authoritative entitlement decision that produced each safe DTO.
    const unlockedStates = Object.fromEntries(
      posts.map((post) => [post.id, post.is_locked !== true])
    );
    const safePosts = posts;

    return privateMediaJson({
      posts: safePosts,
      unlockedStates,
    });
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
