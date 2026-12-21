import { privateMediaJson } from "@/lib/media-response";
import { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase-server";
import { getEligibleCreatorProfiles, getPostAccessMap, sanitizePostForViewer } from "@/lib/posts";
import { getPostsMedia } from "@/lib/post-media";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { getVisitorCountry, isCountryBlocked } from "@/lib/geo-utils";
import { HttpError } from "@/lib/http-errors";
import { requireMediaViewer, mediaError } from "@/lib/media-server";

/**
 * GET /api/tags/[tag]/posts
 * Get posts with a specific tag
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ tag: string }> }) {
  try {
    const { user } = await requireMediaViewer(request);
    if (!user) {
      return privateMediaJson({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const { tag } = await params;
    let decodedTag: string;
    try {
      decodedTag = decodeURIComponent(tag);
    } catch {
      return privateMediaJson({ success: false, error: "Invalid tag" }, { status: 400 });
    }
    if (!decodedTag || decodedTag.length > 100) {
      return privateMediaJson({ success: false, error: "Invalid tag" }, { status: 400 });
    }

    const supabase = await createClient();

    // First, find the tag by name
    const { data: tagData, error: tagError } = await supabase
      .from("tags")
      .select("id, name, category")
      .ilike("name", decodedTag)
      .maybeSingle();

    if (tagError) {
      return privateMediaJson(
        { success: false, error: "Tags temporarily unavailable" },
        { status: 503 }
      );
    }
    if (!tagData) {
      return privateMediaJson({
        success: true,
        tag: { name: decodedTag, category: "content" },
        posts: [],
      });
    }

    // Get post IDs associated with this tag
    const { data: postTags, error: postTagsError } = await supabase
      .from("post_tags")
      .select("post_id")
      .eq("tag_id", tagData.id);

    if (postTagsError) {
      console.error("[api/tags/[tag]/posts] post_tags error:", postTagsError);
      return privateMediaJson({ success: false, error: "Failed to fetch posts" }, { status: 500 });
    }

    if (!postTags || postTags.length === 0) {
      return privateMediaJson({ success: true, tag: tagData, posts: [] });
    }

    const postIds = postTags.map((pt) => pt.post_id);

    // The session client preserves viewer RLS; public labels never query private profiles.
    const { data: posts, error: postsError } = await getSupabaseAdminClient()
      .from("posts")
      .select(
        "id, creator_id, title, content, media_url, is_locked, visibility, price_cents, preview_enabled, watermark_enabled, likes_count, created_at"
      )
      .in("id", postIds)
      .is("deleted_at", null)
      .is("archived_at", null)
      .eq("review_status", "approved")
      .order("created_at", { ascending: false });

    if (postsError) {
      console.error("[api/tags/[tag]/posts] posts error:", postsError);
      return privateMediaJson({ success: false, error: "Failed to fetch posts" }, { status: 500 });
    }

    const creators = await getEligibleCreatorProfiles((posts ?? []).map((post) => post.creator_id));
    const country = await getVisitorCountry();
    const visiblePosts = (posts ?? []).filter((post) => {
      const creator = creators.get(post.creator_id);
      return creator && !isCountryBlocked(creator.blocked_countries, country);
    });
    const access = await getPostAccessMap(visiblePosts, user.id);
    const media = await getPostsMedia(visiblePosts.map((post) => post.id));
    return privateMediaJson(
      {
        success: true,
        tag: tagData,
        posts: visiblePosts.map((post) =>
          sanitizePostForViewer(
            {
              ...post,
              media_url: null,
              media: media.get(post.id) ?? [],
              creator: (() => {
                const creator = creators.get(post.creator_id)!;
                return {
                  id: creator.id,
                  display_name: creator.display_name,
                  avatar_url: creator.avatar_url,
                };
              })(),
            },
            access.get(post.id) === true
          )
        ),
      },
      { headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } }
    );
  } catch (err: unknown) {
    if (err instanceof HttpError) return mediaError(err);
    console.error("[api/tags/[tag]/posts] Exception:", err);
    return privateMediaJson(
      { success: false, error: "Posts temporarily unavailable" },
      { status: 503 }
    );
  }
}
