/**
 * Creators 数据访问层
 * Money & Access MVP
 */

import { getSupabaseUniversalClient } from "./supabase-universal";
import type { PublicExternalLink } from "./external-links";

export type Creator = {
  id: string;
  display_name: string;
  username?: string | null;
  avatar_url?: string;
  bio?: string;
  created_at: string;
  is_verified?: boolean;
  is_founding_creator?: boolean;
  category?: string | null;
  subscription_price_cents?: number | null;
  subscribers_count?: number | null;
  subscriber_count?: number | null;
  external_links?: PublicExternalLink[];
  tags?: string[];
};

const PUBLIC_CREATOR_FIELDS =
  "id, display_name, username, avatar_url, bio, created_at, is_verified, is_founding_creator, category, subscription_price_cents";

type PublicCreatorRow = {
  id: string;
  display_name: string | null;
  username: string | null;
  avatar_url: string | null;
  bio: string | null;
  created_at: string;
  is_verified: boolean | null;
  is_founding_creator: boolean | null;
  category: string | null;
  subscription_price_cents: number | null;
};

function publicCreator(row: PublicCreatorRow): Creator {
  return {
    id: row.id,
    display_name: row.display_name ?? "",
    username: row.username ?? null,
    avatar_url: row.avatar_url ?? undefined,
    bio: row.bio ?? undefined,
    created_at: row.created_at,
    is_verified: row.is_verified ?? false,
    is_founding_creator: row.is_founding_creator ?? false,
    category: row.category ?? null,
    subscription_price_cents: row.subscription_price_cents,
  };
}

/** Optional public decorations may degrade without opening private profiles. */
async function getCreatorPublicExtras(creatorId: string): Promise<{
  external_links: PublicExternalLink[];
  tags: string[];
}> {
  const supabase = await getSupabaseUniversalClient();
  const [linksResult, tagsResult] = await Promise.all([
    supabase
      .from("creator_external_links")
      .select("id, url, label")
      .eq("creator_id", creatorId)
      .eq("status", "approved")
      .order("created_at", { ascending: true }),
    supabase.from("creator_tags").select("tags(name)").eq("creator_id", creatorId),
  ]);
  const external_links = (linksResult.data ?? []).map((row) => ({
    id: row.id,
    url: row.url,
    label: row.label,
  })) as PublicExternalLink[];
  const tags = (tagsResult.data ?? [])
    .map((row) => {
      const tag = (row as { tags: { name: string } | { name: string }[] | null }).tags;
      return Array.isArray(tag) ? tag[0]?.name : tag?.name;
    })
    .filter((name): name is string => typeof name === "string");
  return { external_links, tags };
}

/** Only the public projection can authorize a creator's public presence. */
export async function listCreators(): Promise<Creator[] | null> {
  try {
    const supabase = await getSupabaseUniversalClient();
    const { data, error } = await supabase
      .from("public_creator_profiles")
      .select(PUBLIC_CREATOR_FIELDS)
      .order("created_at", { ascending: false });
    if (error) {
      console.error("[creators] listCreators error:", error);
      return null;
    }
    return (data ?? []).map((row) => publicCreator(row as PublicCreatorRow));
  } catch (error) {
    console.error("[creators] listCreators exception:", error);
    return null;
  }
}

export class CreatorLookupError extends Error {
  constructor() {
    super("Creator profile service is unavailable");
    this.name = "CreatorLookupError";
  }
}

/** Missing/banned creators never fall back to stale creators or private profiles. */
export async function getCreator(creatorId: string): Promise<Creator | null> {
  try {
    const supabase = await getSupabaseUniversalClient();
    const { data, error } = await supabase
      .from("public_creator_profiles")
      .select(PUBLIC_CREATOR_FIELDS)
      .eq("id", creatorId)
      .maybeSingle();
    if (error) {
      if (error.code === "22P02") return null;
      throw new CreatorLookupError();
    }
    if (!data) return null;
    let extras: { external_links: PublicExternalLink[]; tags: string[] } = {
      external_links: [],
      tags: [],
    };
    try {
      extras = await getCreatorPublicExtras(creatorId);
    } catch {
      // Optional decorations must not make an existing public creator disappear.
      console.error("[creators] optional creator decorations unavailable");
    }
    return { ...publicCreator(data as PublicCreatorRow), ...extras };
  } catch (error) {
    console.error("[creators] getCreator lookup unavailable");
    throw error instanceof CreatorLookupError ? error : new CreatorLookupError();
  }
}
