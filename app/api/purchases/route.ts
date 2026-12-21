import { readLibraryCursor } from "@/lib/creator-library";
import type { NextRequest } from "next/server";
import { requireMediaViewer } from "@/lib/media-server";
import { mediaError, privateMediaJson } from "@/lib/media-response";
import { getVisitorCountry, isCountryBlocked } from "@/lib/geo-utils";
import { getSupabaseServerClient } from "@/lib/supabase-server";

// Receipts use the buyer session and post RLS. Body and media require a fresh detail request.
export async function GET(request: NextRequest) {
  try {
    const { user } = await requireMediaViewer(request);
    const expected = request.headers.get("X-Expected-User-Id");
    if (expected !== null && expected !== user.id)
      return privateMediaJson({ error: "Account changed" }, { status: 409 });
    const supabase = await getSupabaseServerClient();
    const raw = request.nextUrl.searchParams.get("cursor");
    const cursor = raw === null ? null : readLibraryCursor(raw);
    if (raw !== null && !cursor)
      return privateMediaJson({ error: "Invalid cursor" }, { status: 400 });
    const pageSize = 200;
    let query = supabase
      .from("purchases")
      .select(
        `
        id,
        post_id,
        paid_amount_cents,
        created_at,
        posts:post_id (
          id,
          title,
          creator_id
        )
      `
      )
      .eq("fan_id", user.id);
    if (cursor)
      query = query.or(
        `created_at.lt.${cursor.created},and(created_at.eq.${cursor.created},id.lt.${cursor.id})`
      );
    const { data, error } = await query
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(pageSize + 1);

    if (error) throw error;

    type PurchasePost = {
      id: string;
      title?: string | null;
      creator_id: string;
    };

    type PurchaseRow = {
      id: string;
      post_id: string;
      paid_amount_cents: number;
      created_at: string;
      posts: PurchasePost | PurchasePost[] | null;
    };

    const rows = ((data || []) as unknown as PurchaseRow[]).slice(0, pageSize).map((row) => ({
      ...row,
      posts: row.posts ?? null,
    }));
    const getPost = (posts: PurchaseRow["posts"]): PurchasePost | null => {
      if (!posts) return null;
      return Array.isArray(posts) ? (posts[0] ?? null) : posts;
    };
    const creatorIds = Array.from(
      new Set(rows.map((row) => getPost(row.posts)?.creator_id).filter((id): id is string => !!id))
    );

    const { data: creators, error: creatorError } =
      creatorIds.length > 0
        ? await supabase
            .from("public_creator_profiles")
            .select("id, display_name, avatar_url, blocked_countries")
            .in("id", creatorIds)
        : { data: [], error: null };
    if (creatorError) throw creatorError;
    const country = await getVisitorCountry();
    type CreatorRow = {
      blocked_countries: string[] | null;
      id: string;
      display_name: string | null;
      avatar_url: string | null;
    };
    const creatorMap = new Map(
      ((creators as CreatorRow[] | null) || [])
        .filter((c) => !country || !isCountryBlocked(c.blocked_countries, country))
        .map((creator) => [
          creator.id,
          { id: creator.id, display_name: creator.display_name, avatar_url: creator.avatar_url },
        ])
    );

    const list = rows.map((row) => {
      const post = getPost(row.posts);
      const creator = post?.creator_id ? creatorMap.get(post.creator_id) : null;
      return {
        id: row.id,
        post_id: row.post_id,
        paid_amount_cents: row.paid_amount_cents,
        created_at: row.created_at,
        amount: row.paid_amount_cents / 100,
        post:
          post && creator
            ? {
                id: post.id,
                title: post.title || "",
                creator_id: post.creator_id,
                creator: creator || null,
              }
            : null,
      };
    });

    const last = rows.at(-1);
    const nextCursor =
      last && data && data.length > pageSize ? last.created_at + "|" + last.id : null;
    if (nextCursor && !readLibraryCursor(nextCursor)) throw Error("Invalid purchase cursor");
    return privateMediaJson({ data: list, nextCursor });
  } catch (error) {
    return mediaError(error);
  }
}
