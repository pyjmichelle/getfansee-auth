import { privateMediaJson } from "@/lib/media-response";
import { NextRequest } from "next/server";
import { HttpError } from "@/lib/http-errors";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { getVisitorCountry, isCountryBlocked } from "@/lib/geo-utils";
import {
  CreatorEligibilityLookupError,
  getEligibleCreatorProfiles,
  getPostAccessMap,
  sanitizePostForViewer,
  updatePost,
} from "@/lib/posts";
import { getPostMedia } from "@/lib/post-media";
import { parsePostPayload } from "@/lib/post-payload";
import { PRIVATE_MEDIA_HEADERS, mediaError, requireMediaViewer } from "@/lib/media-server";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const resolvedParams = await params;
    const postId = resolvedParams.id;

    const liveViewer = await requireMediaViewer(_request);
    const { user } = liveViewer;

    if (!user) {
      return privateMediaJson({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    let post: Record<string, unknown> | null = null;

    try {
      const adminSupabase = getSupabaseAdminClient();
      const { data, error: postError } = await adminSupabase
        .from("posts")
        .select(
          `
          id, creator_id, title, content, media_url, visibility, price_cents,
          preview_enabled, watermark_enabled, likes_count, created_at, review_status, archived_at,
          creator:profiles!posts_creator_id_fkey(
            id,
            display_name,
            avatar_url
          )
        `
        )
        .eq("id", postId)
        .is("deleted_at", null)
        .single();

      if (postError && postError.code !== "PGRST116") {
        return privateMediaJson(
          { success: false, error: "Service temporarily unavailable" },
          { status: 503 }
        );
      }
      if (!postError && data) {
        post = { ...data };
      }
    } catch (adminError) {
      console.warn(
        "[GET /api/posts/[id]] Post lookup unavailable:",
        adminError instanceof Error ? adminError.message : adminError
      );
      return privateMediaJson(
        { success: false, error: "Service temporarily unavailable" },
        { status: 503 }
      );
    }

    if (!post) {
      return privateMediaJson({ success: false, error: "Post not found" }, { status: 404 });
    }

    // Admin reads must enforce moderation separately from paid entitlement.
    if (post.creator_id !== user.id && post.review_status !== "approved") {
      return privateMediaJson({ success: false, error: "Post not found" }, { status: 404 });
    }
    {
      const country = await getVisitorCountry();
      const creators = await getEligibleCreatorProfiles([post.creator_id as string]);
      const creator = creators.get(post.creator_id as string);
      if (!creator || (country && isCountryBlocked(creator.blocked_countries, country))) {
        return privateMediaJson({ success: false, error: "Post not found" }, { status: 404 });
      }
    }
    const access = await getPostAccessMap(
      [
        {
          id: postId,
          creator_id: post.creator_id as string,
          visibility: post.visibility as string,
        },
      ],
      user.id,
      liveViewer
    );
    const canView = access.get(postId) === true;
    // An archive cannot be advertised as a locked preview or a new purchase.
    if (
      post.archived_at != null &&
      post.creator_id !== user.id &&
      (post.visibility !== "ppv" || !canView)
    ) {
      return privateMediaJson({ success: false, error: "Post not found" }, { status: 404 });
    }
    const canInteract = post.archived_at == null;
    delete post.archived_at;
    post.media = await getPostMedia(postId);
    post.media_url = null;
    const safePost = sanitizePostForViewer(post, canView);

    return privateMediaJson(
      {
        success: true,
        post: safePost,
        canView,
        canInteract,
      },
      { headers: PRIVATE_MEDIA_HEADERS }
    );
  } catch (error: unknown) {
    if (error instanceof HttpError) return mediaError(error);
    if (error instanceof CreatorEligibilityLookupError) {
      return privateMediaJson(
        { success: false, error: "Service temporarily unavailable" },
        { status: 503 }
      );
    }
    return mediaError(error);
  }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireMediaViewer(request, true);
    const body = parsePostPayload(await request.json(), true);
    const success = await updatePost((await params).id, body);
    if (!success)
      return privateMediaJson(
        { success: false, error: "Post could not be saved" },
        { status: 503, headers: PRIVATE_MEDIA_HEADERS }
      );
    return privateMediaJson({ success: true }, { headers: PRIVATE_MEDIA_HEADERS });
  } catch (error) {
    return mediaError(error);
  }
}
