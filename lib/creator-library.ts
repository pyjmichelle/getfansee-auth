import { UUID_RE } from "./media-contract";
import type { Post } from "./types";

export const LIBRARY_PAGE_SIZE = 24;
export type LibraryCursor = { created: string; id: string };

// Preserve Postgres microseconds. Only strictly validated values may enter a PostgREST filter.
export function readLibraryCursor(value: string): LibraryCursor | null {
  const [created, id, ...rest] = value.split("|");
  if (
    rest.length ||
    !id ||
    !UUID_RE.test(id) ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(created) ||
    created.startsWith("0000-") ||
    Number(created.slice(11, 13)) > 23 ||
    !Number.isFinite(Date.parse(created)) ||
    new Date(created.slice(0, 10) + "T00:00:00Z").toISOString().slice(0, 10) !==
      created.slice(0, 10)
  )
    return null;
  return { created, id };
}

export function libraryPage(rows: Post[]) {
  const posts = rows.slice(0, LIBRARY_PAGE_SIZE);
  const last = posts.at(-1);
  if (rows.length <= LIBRARY_PAGE_SIZE || !last) return { posts, nextCursor: null };
  const nextCursor = last.created_at + "|" + last.id;
  if (!readLibraryCursor(nextCursor)) throw Error("Invalid library cursor");
  return { posts, nextCursor };
}

export async function* loadLibrary(owner: string, signal: AbortSignal) {
  let cursor: string | null = null;
  const seen = new Set<string>();
  const ids = new Set<string>();
  do {
    const params = new URLSearchParams({ paged: "1" });
    if (cursor) params.set("cursor", cursor);
    const response = await fetch("/api/posts/creator?" + params, {
      signal,
      cache: "no-store",
      headers: { "X-Expected-User-Id": owner },
    });
    if (!response.ok) throw Error("Post list request failed");
    const data = await response.json();
    signal.throwIfAborted();
    if (
      data?.success !== true ||
      !Array.isArray(data.posts) ||
      data.posts.length > LIBRARY_PAGE_SIZE
    )
      throw Error("Invalid post list response");
    cursor = data.nextCursor;
    if (cursor !== null) {
      if (
        typeof cursor !== "string" ||
        !readLibraryCursor(cursor) ||
        seen.has(cursor) ||
        !data.posts.length
      )
        throw Error("Invalid next page");
      seen.add(cursor);
    }
    const posts: Post[] = [];
    for (const post of data.posts) {
      if (!post?.id || post.creator_id !== owner) throw Error("Invalid library owner");
      if (!ids.has(post.id)) posts.push(post);
      ids.add(post.id);
    }
    yield { posts, more: cursor !== null };
    signal.throwIfAborted();
  } while (cursor);
}
