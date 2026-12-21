import { LIBRARY_PAGE_SIZE, type LibraryCursor } from "./creator-library";
import { reviewStatus } from "./post-review";
import "server-only";

/**
 * Posts 数据访问层
 * Phase 1: Creator 发帖和 Feed
 *
 * 注意：此文件包含服务端逻辑，不应被客户端组件直接导入
 * 客户端应通过 API 路由访问数据
 */

import { getSupabaseAdminClient } from "./supabase-admin";
import { getCurrentUser } from "./auth-server";
import { getVisitorCountry, isCountryBlocked } from "./geo-utils";
import { batchCheckSubscriptions, batchCheckPurchases } from "./paywall";
import type { Post, PostVisibility } from "./types";
import { HttpError } from "./http-errors";
import { MAX_MEDIA_FILES, UUID_RE, type MediaFile } from "./media-contract";
import { getOwnerUpload, requireMediaViewer, verifyStoredUpload } from "./media-server";

/** A missing public creator is unavailable content; a failed lookup is an outage. */
export class CreatorEligibilityLookupError extends Error {
  constructor() {
    super("Creator eligibility lookup unavailable");
    this.name = "CreatorEligibilityLookupError";
  }
}

interface PublicCreatorProfile {
  id: string;
  display_name: string | null;
  avatar_url: string | null;
  blocked_countries: string[] | null;
  is_verified: boolean | null;
}

/** Projection membership excludes banned/non-creator profiles; missing profiles are unavailable. */
export async function getEligibleCreatorProfiles(
  creatorIds: string[]
): Promise<Map<string, PublicCreatorProfile>> {
  if (creatorIds.length === 0) return new Map();
  try {
    const { data, error } = await getSupabaseAdminClient()
      .from("public_creator_profiles")
      .select("id, display_name, avatar_url, blocked_countries, is_verified")
      .in("id", creatorIds);
    if (error) throw error;
    return new Map(
      ((data || []) as PublicCreatorProfile[]).map((profile) => [profile.id, profile])
    );
  } catch (error) {
    console.error("[posts] Cannot verify creator eligibility", error);
    throw new CreatorEligibilityLookupError();
  }
}

/** Only safe metadata may cross a server/client boundary for locked content. */
export function sanitizePostForViewer<
  T extends {
    content?: unknown;
    media_url?: unknown;
    media?: unknown;
    is_locked?: unknown;
  },
>(post: T, canView: boolean): T {
  if (canView)
    return {
      ...post,
      media_url: null,
      preview_url: undefined,
      watermarked_path: null,
      is_locked: false,
    };
  return {
    ...post,
    content: "",
    media_url: null,
    is_locked: true,
    preview_enabled: false,
    preview_url: undefined,
    watermarked_path: null,
    // An original video URL is never a preview: client playback limits can be bypassed.
    media: Array.isArray(post.media)
      ? post.media.map((media) => ({
          id: media.id,
          media_type: media.media_type,
          file_name: media.file_name,
          file_size: media.file_size,
          sort_order: media.sort_order,
          media_url: "",
          preview_url: undefined,
          watermarked_path: null,
          is_locked: true,
        }))
      : undefined,
  };
}

export async function getPostAccessMap(
  posts: Array<{ id: string; creator_id?: string; visibility?: string }>,
  userId: string | null,
  liveViewer?: Awaited<ReturnType<typeof requireMediaViewer>>
): Promise<Map<string, boolean>> {
  // The optional context comes only from the server's live profile lookup, never a client age flag.
  const hasOwnedPaid =
    !!userId && posts.some((post) => post.creator_id === userId && post.visibility !== "free");
  const viewer = hasOwnedPaid ? (liveViewer ?? (await requireMediaViewer())) : undefined;
  const ownerPaidAllowed =
    viewer?.user.id === userId &&
    viewer?.profile.role === "creator" &&
    viewer?.profile.is_banned === false &&
    viewer?.profile.age_verified === true;
  const gated = posts.filter((post) => post.creator_id !== userId && post.visibility !== "free");
  const [subscriptions, purchases] = await Promise.all([
    batchCheckSubscriptions(
      userId,
      [
        ...new Set(
          gated
            .filter((post) => post.visibility === "subscribers")
            .map((post) => post.creator_id)
            .filter((id): id is string => !!id)
        ),
      ],
      true
    ),
    batchCheckPurchases(
      userId,
      gated.filter((post) => post.visibility === "ppv").map((post) => post.id),
      true
    ),
  ]).catch(() => {
    throw new HttpError(503, "ACCESS_UNAVAILABLE", "Content access temporarily unavailable");
  });
  return new Map(
    posts.map((post) => [
      post.id,
      post.visibility === "free" ||
        (!!userId && post.creator_id === userId
          ? ownerPaidAllowed && (post.visibility === "subscribers" || post.visibility === "ppv")
          : (post.visibility === "subscribers" && !!subscriptions.get(post.creator_id ?? "")) ||
            (post.visibility === "ppv" && !!purchases.get(post.id))),
    ])
  );
}

// 重新导出类型供其他模块使用
export type { Post, PostVisibility };

/**
 * 创建 post（仅 creator 可创建）
 * @param params Post 参数
 * @returns post.id 或 null（失败）
 */
export async function createPost(params: {
  requestId?: string;
  expectedOwner?: string;
  title?: string;
  content: string;
  media_url?: string; // 向后兼容（单个媒体）
  mediaFiles?: MediaFile[];
  visibility: PostVisibility;
  price_cents?: number | null;
  preview_enabled?: boolean;
  watermark_enabled?: boolean;
}): Promise<
  | { success: true; postId: string }
  | {
      success: false;
      error: string;
      details?: { code?: string; details?: string; hint?: string; role?: string | null };
    }
> {
  try {
    // 检查当前用户是否为 creator
    const user = await getCurrentUser();
    if (!user) {
      console.error("[posts] createPost: no user - user not authenticated");
      return { success: false, error: "User not authenticated" };
    }

    const { profile, user: viewer } = await requireMediaViewer(undefined, true);
    if (params.expectedOwner && (params.expectedOwner !== user.id || viewer.id !== user.id))
      return { success: false, error: "Account changed", details: { code: "GF409" } };
    if (!profile) {
      console.error("[posts] createPost: profile not found for user", user.id);
      return { success: false, error: "Profile not found" };
    }

    if (profile.role !== "creator") {
      console.error("[posts] createPost: user is not a creator", {
        userId: user.id,
        role: profile.role,
      });
      return { success: false, error: "User is not a creator", details: { role: profile.role } };
    }

    // Same paid predicate as getCreatorEligibility; test flags never grant media access.
    if (params.visibility !== "free" && !profile.age_verified) {
      return { success: false, error: "KYC verification required for paid content" };
    }

    // 验证参数
    if (params.visibility === "ppv" && (!params.price_cents || params.price_cents <= 0)) {
      console.error("[posts] createPost: ppv post must have price_cents > 0", {
        priceCents: params.price_cents,
      });
      return { success: false, error: "PPV posts must have a price greater than $0" };
    }

    if (params.media_url) return { success: false, error: "Legacy media URLs are not accepted" };
    let lookupOnly = false;
    try {
      await validatePostUploads(user.id, params.mediaFiles ?? []);
    } catch (error) {
      // A successful prior commit consumes its uploads. Never write after failed validation.
      if (!params.requestId) throw error;
      lookupOnly = true;
    }
    const args = {
      p_owner: user.id,
      p_fields: {
        title: params.title || null,
        content: params.content,
        visibility: params.visibility,
        price_cents: params.price_cents ?? 0,
        preview_enabled: params.preview_enabled ?? false,
        watermark_enabled: params.watermark_enabled ?? true,
      },
      p_uploads: (params.mediaFiles ?? []).map((file) => file.uploadId),
    };
    const db = getSupabaseAdminClient();
    const { data: postId, error } = params.requestId
      ? await db.rpc("create_post_once", {
          ...args,
          p_request: params.requestId,
          p_lookup_only: lookupOnly,
        })
      : await db.rpc("commit_media_post", { ...args, p_post: null });
    if (error?.code === "GF409")
      return { success: false, error: "Submission conflict", details: { code: "GF409" } };
    if (error || !postId) return { success: false, error: "Post could not be saved" };

    return { success: true, postId };
  } catch (err) {
    console.error("[posts] createPost exception:", err);
    const message = err instanceof Error ? err.message : "Unknown error";
    return { success: false, error: message };
  }
}

/**
 * 获取某个 creator 的 posts
 * @param creatorId Creator ID
 * @param visitorCountry 访客国家代码（可选，用于地理屏蔽）
 * @returns Post 数组（包含 media），如果被地理屏蔽则返回空数组
 */
export async function listCreatorPosts(
  creatorId: string,
  visitorCountry?: string | null,
  page?: { cursor: LibraryCursor | null }
): Promise<Post[]> {
  try {
    // Use admin client to bypass RLS — creator profile pages must show all
    // posts (with lock overlays) even to fans who haven't subscribed/purchased.
    const liveViewer = await requireMediaViewer();
    const { user } = liveViewer;
    if (page && (user.id !== creatorId || liveViewer.profile.role !== "creator"))
      throw new HttpError(403, "CREATOR_REQUIRED", "Creator access required");
    const supabase = getSupabaseAdminClient();
    // 如果没有提供访客国家，尝试从 headers 获取
    if (visitorCountry === undefined) {
      visitorCountry = await getVisitorCountry();
    }

    // Eligibility is required even when no visitor country is available.
    const creators = await getEligibleCreatorProfiles([creatorId]);
    const creator = creators.get(creatorId);
    if (
      !creator ||
      (visitorCountry && isCountryBlocked(creator.blocked_countries, visitorCountry))
    ) {
      if (page) throw new HttpError(403, "LIBRARY_UNAVAILABLE", "Creator library unavailable");
      return [];
    }

    // 查询 posts（过滤已删除的，不再需要 JOIN profiles，因为我们已经单独查询了）
    let postsQuery = supabase
      .from("posts")
      .select("*")
      .eq("creator_id", creatorId)
      .is("deleted_at", null);
    if (!page) postsQuery = postsQuery.is("archived_at", null);
    if (user?.id !== creatorId) postsQuery = postsQuery.eq("review_status", "approved");
    if (page?.cursor) {
      const { created, id } = page.cursor;
      postsQuery = postsQuery.or(
        `created_at.lt.${created},and(created_at.eq.${created},id.lt.${id})`
      );
    }
    const ordered = postsQuery.order("created_at", { ascending: false });
    const { data, error } = await (page
      ? ordered.order("id", { ascending: false }).limit(LIBRARY_PAGE_SIZE + 1)
      : ordered);

    if (error) {
      console.error("[posts] listCreatorPosts error:", error);
      throw new HttpError(503, "POSTS_UNAVAILABLE", "Content temporarily unavailable");
    }

    interface PostData {
      id: string;
      creator_id: string;
      title: string | null;
      content: string;
      media_url: string | null;
      is_locked: boolean;
      visibility: string;
      price_cents: number | null;
      preview_enabled: boolean;
      watermark_enabled: boolean | null;
      review_status?: unknown;
      archive_version?: string;
      archived_at?: string | null;
      likes_count: number | null;
      created_at: string;
    }
    const posts = (data || [])
      .filter((post: PostData) => (page ? post.creator_id === user.id : post.archived_at == null))
      .map((post: PostData) => ({
        ...(page ? { archived_at: post.archived_at ?? null } : {}),
        ...(page &&
        post.review_status === "approved" &&
        (post.visibility === "free" ||
          (post.visibility === "ppv" && liveViewer.profile.age_verified === true)) &&
        typeof post.archive_version === "string" &&
        UUID_RE.test(post.archive_version)
          ? { archive_version: post.archive_version }
          : {}),
        id: post.id,
        creator_id: post.creator_id,
        ...(user.id === creatorId && post.creator_id === user.id
          ? { review_status: reviewStatus(post.review_status) }
          : {}),
        title: post.title,
        content: post.content,
        media_url: null,
        is_locked: post.is_locked || post.visibility !== "free",
        visibility: post.visibility ?? "",
        price_cents: post.price_cents ?? null,
        preview_enabled: post.preview_enabled || false,
        watermark_enabled: post.watermark_enabled !== undefined ? post.watermark_enabled : true,
        likes_count: post.likes_count ?? null,
        created_at: post.created_at,
      }));

    // 加载媒体资源
    const postIds = posts.map((p) => p.id);
    if (postIds.length > 0) {
      const { getPostsMedia } = await import("./post-media");
      const mediaMap = await getPostsMedia(postIds);
      posts.forEach((post) => {
        const media = mediaMap.get(post.id)?.map((m) => ({
          id: m.id,
          media_url: m.media_url,
          preview_url: m.preview_url,
          watermarked_path: m.watermarked_path || null,
          media_type: m.media_type,
          file_name: m.file_name,
          file_size: m.file_size,
          sort_order: m.sort_order,
          is_locked: m.is_locked,
        }));
        if (media) {
          (post as Post).media = media;
        }
      });
    }

    const access = await getPostAccessMap(posts, user?.id ?? null, liveViewer);
    return posts.map((post) => sanitizePostForViewer(post, access.get(post.id) === true));
  } catch (err) {
    if (err instanceof CreatorEligibilityLookupError || err instanceof HttpError) throw err;
    console.error("[posts] listCreatorPosts exception:", err);
    throw new HttpError(503, "POSTS_UNAVAILABLE", "Content temporarily unavailable");
  }
}

/**
 * 获取单个 post（用于编辑）
 * @param postId Post ID
 * @returns Post 或 null
 */
export async function getPost(postId: string): Promise<Post | null> {
  try {
    const liveViewer = await requireMediaViewer(undefined, true);
    const { user } = liveViewer;
    const supabase = getSupabaseAdminClient();
    const { data, error } = await supabase
      .from("posts")
      .select("*")
      .eq("id", postId)
      .eq("creator_id", user.id)
      .is("deleted_at", null)
      .is("archived_at", null)
      .single();

    if (error || !data) {
      console.error("[posts] getPost error:", error);
      return null;
    }

    const post: Post = {
      id: data.id,
      creator_id: data.creator_id,
      title: data.title,
      content: data.content,
      media_url: null,
      is_locked: data.is_locked || data.visibility !== "free",
      visibility: data.visibility || "free",
      price_cents: data.price_cents || null,
      preview_enabled: data.preview_enabled || false,
      watermark_enabled: data.watermark_enabled !== undefined ? data.watermark_enabled : true,
      created_at: data.created_at,
    };

    // 加载媒体资源
    const { getPostsMedia } = await import("./post-media");
    const mediaMap = await getPostsMedia([postId]);
    const media = mediaMap.get(postId)?.map((m) => ({
      id: m.id,
      media_url: m.media_url,
      preview_url: m.preview_url,
      watermarked_path: m.watermarked_path || null,
      media_type: m.media_type,
      file_name: m.file_name,
      file_size: m.file_size,
      sort_order: m.sort_order,
      is_locked: m.is_locked,
    }));
    if (media) {
      post.media = media;
    }

    const access = await getPostAccessMap([post], user.id, liveViewer);
    return sanitizePostForViewer(post, access.get(post.id) === true);
  } catch (err) {
    console.error("[posts] getPost exception:", err);
    return null;
  }
}

/**
 * 获取 Feed（最近 N 条 posts，包含 creator 信息）
 * @param limit 限制数量，默认 20
 * @param visitorCountry 访客国家代码（可选，用于地理屏蔽）
 * @returns Post 数组（包含 creator 信息和 media，带权限检查）
 */
export async function listFeed(
  limit: number = 20,
  offset: number = 0,
  visitorCountry?: string | null
): Promise<Post[]> {
  try {
    // Use admin client to bypass RLS — the feed must surface all posts (with
    // lock overlays for gated content). The strict `posts_select_visible` RLS
    // policy (migration 013/033) would otherwise hide any subscribers/PPV post
    // from fans who haven't yet subscribed or purchased, making the feed empty.
    // Application-level access control (canViewPost) is applied separately.
    const liveViewer = await requireMediaViewer();
    const { user } = liveViewer;
    const adminSupabase = getSupabaseAdminClient();
    const userId = user?.id || null;

    // 如果没有提供访客国家，尝试从 headers 获取
    if (visitorCountry === undefined) {
      visitorCountry = await getVisitorCountry();
    }

    // 查询 posts（creator 信息通过 public_creator_profiles 二次查询，避免直接依赖 profiles 表）
    const { data, error } = await adminSupabase
      .from("posts")
      .select(
        `
        id,
        creator_id,
        title,
        content,
        media_url,
        is_locked,
        visibility,
        price_cents,
        preview_enabled,
        watermark_enabled,
        likes_count,
        created_at
      `
      )
      .is("deleted_at", null)
      .is("archived_at", null)
      .eq("review_status", "approved")
      .order("created_at", { ascending: false })
      .range(offset, offset + limit * 2 - 1); // 获取更多，因为可能被地理屏蔽过滤掉一些

    if (error) {
      console.error("[posts] listFeed error:", error);
      throw new HttpError(503, "POSTS_UNAVAILABLE", "Content temporarily unavailable");
    }

    // 地理屏蔽过滤：移除被屏蔽国家的 creator 的 posts
    interface PostWithProfile {
      id: string;
      creator_id: string;
      title: string | null;
      content: string;
      media_url: string | null;
      is_locked: boolean;
      visibility: string;
      price_cents: number | null;
      preview_enabled: boolean;
      watermark_enabled: boolean | null;
      likes_count?: number;
      created_at: string;
    }
    const rawPosts = (data || []) as PostWithProfile[];
    const creatorIds = Array.from(new Set(rawPosts.map((item) => item.creator_id)));
    const creatorProfileMap = await getEligibleCreatorProfiles(creatorIds);

    let filteredData = rawPosts.filter((item: PostWithProfile) => {
      const creatorProfile = creatorProfileMap.get(item.creator_id);
      if (!creatorProfile) return false;
      if (!visitorCountry) return true;

      const blockedCountries = creatorProfile.blocked_countries;
      if (!blockedCountries || blockedCountries.length === 0) {
        return true; // 没有屏蔽任何国家
      }

      // 检查访客国家是否被屏蔽
      const isBlocked = isCountryBlocked(blockedCountries, visitorCountry);
      if (isBlocked) {
        // Removed debug console.log - vercel-react-best-practices
        return false; // 被屏蔽，不返回
      }

      return true;
    });

    // 限制返回数量
    filteredData = filteredData.slice(0, limit);

    // 批量检查权限（订阅和购买状态）- 使用批量查询避免 N+1 问题
    // 注意：这些函数已在文件顶部导入，因为 listFeed 只在服务端使用
    const postIds = filteredData.map((p) => p.id);
    const canViewMap = await getPostAccessMap(filteredData, userId, liveViewer);

    // Which of these posts has the current user already liked? Without this,
    // the like button always renders unliked on load even after a real
    // like was persisted, and refreshing/reopening the feed silently
    // "forgets" the user's own likes.
    const likedPostIds = new Set<string>();
    if (userId && postIds.length > 0) {
      const { data: likedRows } = await adminSupabase
        .from("post_likes")
        .select("post_id")
        .eq("user_id", userId)
        .in("post_id", postIds);
      (likedRows || []).forEach((row: { post_id: string }) => likedPostIds.add(row.post_id));
    }

    // Load each post's tag names so the home feed's tag-filter chips actually
    // match against real data. Without this, `post.tags` was always undefined
    // and selecting any trending tag produced an empty "No posts yet" feed.
    const postTagsMap = new Map<string, string[]>();
    if (postIds.length > 0) {
      const { data: tagRows } = await adminSupabase
        .from("post_tags")
        .select("post_id, tags:tag_id ( name )")
        .in("post_id", postIds);
      (
        tagRows as { post_id: string; tags: { name: string } | { name: string }[] | null }[] | null
      )?.forEach((row) => {
        const tagObj = Array.isArray(row.tags) ? row.tags[0] : row.tags;
        const name = tagObj?.name;
        if (!name) return;
        const existing = postTagsMap.get(row.post_id) ?? [];
        existing.push(name);
        postTagsMap.set(row.post_id, existing);
      });
    }

    const posts: Post[] = filteredData.map((item: PostWithProfile) => {
      const canView = canViewMap.get(item.id) || false;
      const post: Post = {
        id: item.id,
        creator_id: item.creator_id,
        title: item.title,
        content: item.content,
        media_url: null,
        is_locked: !canView && item.visibility !== "free",
        visibility: item.visibility ?? "",
        price_cents: item.price_cents || null,
        preview_enabled: item.preview_enabled || false,
        watermark_enabled: item.watermark_enabled !== undefined ? item.watermark_enabled : true,
        likes_count: item.likes_count ?? 0,
        isLikedByCurrentUser: likedPostIds.has(item.id),
        tags: postTagsMap.get(item.id) ?? [],
        created_at: item.created_at,
        creator: {
          display_name: creatorProfileMap.get(item.creator_id)?.display_name ?? undefined,
          avatar_url: creatorProfileMap.get(item.creator_id)?.avatar_url ?? undefined,
          is_verified: creatorProfileMap.get(item.creator_id)?.is_verified ?? false,
        },
      };

      // Removed debug console.log - vercel-react-best-practices

      return post;
    });

    // 加载媒体资源并应用权限检查
    if (postIds.length > 0) {
      const { getPostsMedia } = await import("./post-media");
      const mediaMap = await getPostsMedia(postIds);
      posts.forEach((post) => {
        const canView = canViewMap.get(post.id) || false;
        const mediaList = mediaMap.get(post.id) || [];

        (post as Post).media = mediaList.map((m) => {
          const isLocked = !canView && post.visibility !== "free";

          return {
            id: m.id,
            media_url: isLocked ? "" : m.media_url,
            preview_url: undefined,
            watermarked_path: isLocked ? null : m.watermarked_path,
            media_type: m.media_type,
            file_name: m.file_name,
            file_size: m.file_size,
            sort_order: m.sort_order,
            is_locked: isLocked,
          };
        });
      });
    }

    return posts.map((post) => sanitizePostForViewer(post, canViewMap.get(post.id) === true));
  } catch (err) {
    if (err instanceof CreatorEligibilityLookupError || err instanceof HttpError) throw err;
    console.error("[posts] listFeed exception:", err);
    throw new HttpError(503, "POSTS_UNAVAILABLE", "Content temporarily unavailable");
  }
}

/**
 * 更新 post（仅 creator 可更新，价格和可见性锁定）
 * @param postId Post ID
 * @param updates 更新字段（title, content, mediaFiles 可更新，price_cents 和 visibility 锁定）
 * @returns true 成功，false 失败
 */
export async function updatePost(
  postId: string,
  updates: { title?: string; content?: string; mediaFiles?: MediaFile[] }
): Promise<boolean> {
  const { user } = await requireMediaViewer(undefined, true);
  await validatePostUploads(user.id, updates.mediaFiles ?? []);
  const fields: Record<string, unknown> = {};
  if (updates.title !== undefined) fields.title = updates.title;
  if (updates.content !== undefined) fields.content = updates.content;
  const { data, error } = await getSupabaseAdminClient().rpc("commit_media_post", {
    p_owner: user.id,
    p_post: postId,
    p_fields: fields,
    p_uploads: (updates.mediaFiles ?? []).map((file) => file.uploadId),
  });
  // commit_media_post serializes edits with archive transitions under the post row lock.
  if (error?.code === "GF409")
    throw new HttpError(409, "POST_CHANGED", "Reload your library before editing.");
  if (error?.code === "GF404") throw new HttpError(404, "POST_UNAVAILABLE", "Post unavailable");
  if (error) throw new Error("Post could not be saved");
  return !!data;
}

async function validatePostUploads(ownerId: string, files: MediaFile[]): Promise<void> {
  if (!Array.isArray(files) || files.length > MAX_MEDIA_FILES)
    throw new Error("Invalid media attachments");
  const ids = new Set<string>();
  for (const file of files) {
    if (!file || ids.has(file.uploadId)) throw new Error("Invalid media attachment");
    ids.add(file.uploadId);
    const row = await getOwnerUpload(file.uploadId, ownerId);
    if (
      row.state !== "ready" ||
      file.fileName !== row.file_name ||
      file.fileSize !== row.file_size ||
      file.mimeType !== row.mime_type ||
      file.type !== (row.mime_type.startsWith("image/") ? "image" : "video")
    )
      throw new Error("Invalid media attachment");
    await verifyStoredUpload(row);
  }
}

/**
 * 删除 post（软删除，仅 creator 可删除）
 * @param postId Post ID
 * @returns true 成功，false 失败
 */
export async function deletePost(postId: string): Promise<boolean> {
  try {
    const supabase = getSupabaseAdminClient();
    const { user } = await requireMediaViewer(undefined, true);

    // 验证是否为 post 的 creator
    const { data: post, error: postError } = await supabase
      .from("posts")
      .select("creator_id, deleted_at, archived_at")
      .eq("id", postId)
      .single();

    if (postError || !post) {
      console.error("[posts] deletePost: post not found", postError);
      return false;
    }

    if (post.creator_id !== user.id || post.archived_at != null || post.deleted_at != null) {
      console.error("[posts] deletePost: not authorized");
      return false;
    }

    // 软删除：设置 deleted_at（保留购买记录）
    const { data: deletedRows, error } = await supabase
      .from("posts")
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", postId)
      .eq("creator_id", user.id)
      .is("deleted_at", null)
      .is("archived_at", null)
      .select("id");

    if (error || deletedRows?.length !== 1) {
      console.error("[posts] deletePost error:", error);
      return false;
    }

    return true;
  } catch (err) {
    console.error("[posts] deletePost exception:", err);
    return false;
  }
}
