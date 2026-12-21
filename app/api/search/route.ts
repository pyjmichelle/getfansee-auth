import { NextRequest, NextResponse } from "next/server";
import { requireMediaViewer } from "@/lib/media-server";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { getEligibleCreatorProfiles, getPostAccessMap } from "@/lib/posts";
import { getVisitorCountry, isCountryBlocked } from "@/lib/geo-utils";
import { getSupabaseRouteHandlerClient } from "@/lib/supabase-route";
import { HttpError, jsonError } from "@/lib/http-errors";

/**
 * GET /api/search?q=keyword&type=all|creators|posts
 * Search Creators and Posts
 */
export async function GET(request: NextRequest) {
  const response = await handleGET(request);
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Vary", "Cookie");
  return response;
}

async function handleGET(request: NextRequest) {
  try {
    const { user, profile } = await requireMediaViewer(request);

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
        ? searchPosts(query, pattern, user.id, !!profile.age_verified)
        : Promise.resolve(null),
    ]);

    if (creatorsResult?.error) {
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
      results.posts = postsResult ?? [];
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

/** Candidate pagination happens before the result limit: inaccessible body hits cannot
 * consume result slots or contribute to a returned total. No source count is exposed. */
async function searchPosts(query: string, pattern: string, userId: string, ageVerified: boolean) {
  const admin = getSupabaseAdminClient();
  const country = await getVisitorCountry();
  const result = [];
  const needle = query.toLocaleLowerCase();
  const pageSize = 100;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await admin
      .from("posts")
      .select("id, creator_id, title, content, visibility, price_cents, likes_count, created_at")
      .is("deleted_at", null)
      .is("archived_at", null)
      .eq("review_status", "approved")
      .or(`title.ilike.${pattern},content.ilike.${pattern}`)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (error) throw new Error("Search unavailable");
    const rows = data ?? [];
    const creators = await getEligibleCreatorProfiles(rows.map((post) => post.creator_id));
    const eligible = rows.filter((post) => {
      const creator = creators.get(post.creator_id);
      return creator && !isCountryBlocked(creator.blocked_countries, country);
    });
    const access = await getPostAccessMap(eligible, userId);
    for (const post of eligible) {
      // Creator KYC applies to the author's own paid draft/read path. A buyer's
      // access follows the gateway's current entitlement and assurance policy;
      // the Creator age_verified field is not an extra buyer KYC requirement.
      const canView =
        access.get(post.id) === true &&
        (post.visibility === "free" || post.creator_id !== userId || ageVerified);
      const titleMatch = String(post.title ?? "")
        .toLocaleLowerCase()
        .includes(needle);
      const bodyMatch =
        canView &&
        String(post.content ?? "")
          .toLocaleLowerCase()
          .includes(needle);
      if (!titleMatch && !bodyMatch) continue;
      const creator = creators.get(post.creator_id);
      result.push({
        id: post.id,
        creator_id: post.creator_id,
        title: post.title,
        content: canView ? post.content : "",
        visibility: post.visibility,
        price_cents: post.price_cents,
        likes_count: post.likes_count,
        created_at: post.created_at,
        profiles: {
          display_name: creator?.display_name ?? undefined,
          avatar_url: creator?.avatar_url ?? undefined,
        },
      });
      if (result.length === 20) return result;
    }
    if (rows.length < pageSize) return result;
  }
}
