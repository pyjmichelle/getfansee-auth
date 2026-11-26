import { privateMediaJson } from "@/lib/media-response";
import { HttpError } from "@/lib/http-errors";
import { mediaError } from "@/lib/media-response";
import { NextRequest, NextResponse } from "next/server";
import { CreatorEligibilityLookupError, listFeed } from "@/lib/posts";
import { getMockPostsWithCreators, shouldUseMockData } from "@/lib/mock-data";
import { type Post } from "@/lib/types";
import { withAuth, serverError } from "@/lib/route-handler";

export const GET = withAuth(async (request: NextRequest, { user }) => {
  try {
    // Parse pagination params
    const { searchParams } = new URL(request.url);
    const limit = Math.min(parseInt(searchParams.get("limit") || "20", 10), 50);
    const offset = parseInt(searchParams.get("offset") || "0", 10);

    // Get feed data
    let posts = await listFeed(limit, offset);

    // If no posts and mock data is enabled, use mock posts
    if (posts.length === 0 && shouldUseMockData()) {
      const mockPosts = getMockPostsWithCreators();
      posts = mockPosts.slice(offset, offset + limit) as Post[];
    }

    // The shared reader already computed current entitlement and sanitized its DTO.
    const unlockedStates = Object.fromEntries(
      posts.map((post) => [post.id, post.is_locked !== true])
    );

    return privateMediaJson({
      posts,
      unlockedStates,
      pagination: {
        limit,
        offset,
        hasMore: posts.length === limit,
      },
    });
  } catch (err: unknown) {
    if (err instanceof HttpError) return mediaError(err);
    if (err instanceof CreatorEligibilityLookupError) {
      return privateMediaJson(
        { success: false, error: "Service temporarily unavailable" },
        { status: 503 }
      );
    }
    console.error("[api] feed error:", err);
    const message = err instanceof Error ? err.message : "Internal server error";
    return serverError(message);
  }
});
