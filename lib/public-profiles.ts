import type { SupabaseClient } from "@supabase/supabase-js";

export type PublicCreatorLabel = {
  id: string;
  display_name: string | null;
  avatar_url: string | null;
};

/** Enrich viewer-visible content without reading another user's private profile. */
export async function getPublicCreatorLabels(
  client: Pick<SupabaseClient, "from">,
  ids: string[]
): Promise<Map<string, PublicCreatorLabel>> {
  if (ids.length === 0) return new Map();
  const requested = new Set(ids);
  const { data, error } = await client
    .from("public_creator_profiles")
    .select("id, display_name, avatar_url")
    .in("id", [...requested]);
  if (error) throw new Error("Creator profiles unavailable");
  return new Map(
    (data ?? [])
      .filter((row) => requested.has(row.id))
      .map((row) => [
        row.id,
        {
          id: row.id,
          display_name: row.display_name ?? null,
          avatar_url: row.avatar_url ?? null,
        },
      ])
  );
}
