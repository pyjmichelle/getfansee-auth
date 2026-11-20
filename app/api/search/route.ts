import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/authz";
import { getSupabaseRouteHandlerClient } from "@/lib/supabase-route";
import { getPublicCreatorLabels } from "@/lib/public-profiles";
import { HttpError, jsonError } from "@/lib/http-errors";

/**
 * GET /api/search?q=keyword&type=all|creators|posts
 * Search Creators and Posts
 */
export async function GET(request: NextRequest) {
  try {
    await requireUser();

    const { searchParams } = new URL(request.url);
    const query = (searchParams.get("q") || "").trim();
    const searchType = (searchParams.get("type") || "all") as "all" | "creators" | "posts";

    if (!["all", "creators", "posts"].includes(searchType) || query.length > 200) {
      return NextResponse.json(
        { success: false, error: "Invalid search parameters" },
        { status: 400 }
      );
    }

    if (query.length < 2) {
      return NextResponse.json({
        success: true,
        creators: [],
        posts: [],
      });
    }

    // Escape PostgREST filter grammar; the entire ilike pattern is a quoted value.
    const pattern = JSON.stringify(`%${query.replace(/[\\%_]/g, "\\$&")}%`);

    // 使用 route handler client（携带用户会话 + RLS），避免业务搜索绕过 RLS
    const supabase = await getSupabaseRouteHandlerClient();
    interface SearchResults {
      success: boolean;
      creators?: Array<{
        id: string;
        display_name: string;
        username?: string;
        avatar_url?: string;
        bio?: string;
        role: string;
      }>;
      posts?: Array<{
        id: string;
        creator_id: string;
        title?: string;
        content: string;
        visibility: string;
        price_cents: number | null;
        likes_count?: number;
        created_at: string;
        profiles?:
          | {
              display_name?: string;
              avatar_url?: string;
            }
          | Array<{
              display_name?: string;
              avatar_url?: string;
            }>;
      }>;
    }
    const results: SearchResults = { success: true, creators: [], posts: [] };

    const wantsCreators = searchType === "all" || searchType === "creators";
    const wantsPosts = searchType === "all" || searchType === "posts";

    // Creators and posts searches are independent — run them concurrently
    // instead of sequentially awaiting one, then the other (previously two
    // full round trips back-to-back for `type=all`, see 2026-07-26 audit).
    const [creatorsResult, postsResult] = await Promise.all([
      wantsCreators
        ? supabase
            .from("public_creator_profiles")
            .select("id, display_name, username, avatar_url, bio, role")
            .or(`display_name.ilike.${pattern},username.ilike.${pattern},bio.ilike.${pattern}`)
            .limit(10)
        : Promise.resolve(null),
      wantsPosts
        ? supabase
            .from("posts")
            .select(
              `
          id,
          creator_id,
          title,
          content,
          visibility,
          price_cents,
          likes_count,
          created_at
        `
            )
            .is("deleted_at", null)
            .eq("review_status", "approved")
            .or(`title.ilike.${pattern},content.ilike.${pattern}`)
            .order("created_at", { ascending: false })
            .limit(20)
        : Promise.resolve(null),
    ]);

    if (creatorsResult?.error || postsResult?.error) {
      console.error("[api/search] Search query failed");
      return NextResponse.json(
        { success: false, error: "Search temporarily unavailable" },
        { status: 503 }
      );
    }
    if (wantsCreators)
      results.creators = (creatorsResult?.data ?? []).map((creator) => ({
        id: creator.id,
        display_name: creator.display_name ?? "",
        username: creator.username ?? undefined,
        avatar_url: creator.avatar_url ?? undefined,
        bio: creator.bio ?? undefined,
        role: creator.role,
      }));
    if (wantsPosts) {
      const rows = postsResult?.data ?? [];
      const labels = await getPublicCreatorLabels(
        supabase,
        rows.map((post) => post.creator_id)
      );
      results.posts = rows
        .filter((post) => labels.has(post.creator_id))
        .map((post) => ({
          id: post.id,
          creator_id: post.creator_id,
          title: post.title,
          content: post.content,
          visibility: post.visibility,
          price_cents: post.price_cents,
          likes_count: post.likes_count,
          created_at: post.created_at,
          profiles: {
            display_name: labels.get(post.creator_id)?.display_name ?? undefined,
            avatar_url: labels.get(post.creator_id)?.avatar_url ?? undefined,
          },
        }));
    }

    return NextResponse.json(results);
  } catch (err: unknown) {
    console.error("[api/search] Exception:", err);
    if (err instanceof HttpError) return jsonError(err);
    return NextResponse.json(
      { success: false, error: "Search temporarily unavailable" },
      { status: 503 }
    );
  }
}
