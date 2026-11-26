/**
 * Post Media 数据访问层
 * Phase 2: 多媒体资源管理
 */

import { getSupabaseAdminClient } from "./supabase-admin";
import { HttpError } from "./http-errors";
import { attachedMediaUrl } from "./media-contract";

export type PostMedia = {
  id: string;
  post_id: string;
  media_url: string;
  preview_url?: string;
  watermarked_path: string | null; // 水印版本路径（仅图片，可选）
  media_type: "image" | "video";
  file_name: string | null;
  file_size: number | null;
  sort_order: number;
  is_locked?: boolean;
  created_at: string;
};

/**
 * 获取 post 的所有媒体资源
 * @param postId Post ID
 * @returns PostMedia 数组
 */
export async function getPostMedia(postId: string): Promise<PostMedia[]> {
  try {
    const supabase = getSupabaseAdminClient();
    const { data, error } = await supabase
      .from("post_media")
      .select(
        "id,post_id,media_type,file_name,file_size,sort_order,created_at,storage_bucket,object_path,upload_id"
      )
      .eq("post_id", postId)
      .order("sort_order", { ascending: true });

    if (error) {
      console.error("[post-media] getPostMedia error:", error);
      throw new HttpError(503, "MEDIA_UNAVAILABLE", "Media temporarily unavailable");
    }

    return (data || []).map(projectMedia);
  } catch (err) {
    console.error("[post-media] getPostMedia exception:", err);
    throw new HttpError(503, "MEDIA_UNAVAILABLE", "Media temporarily unavailable");
  }
}

/**
 * 批量获取多个 posts 的媒体资源
 * @param postIds Post ID 数组
 * @returns Map<postId, PostMedia[]>
 */
export async function getPostsMedia(postIds: string[]): Promise<Map<string, PostMedia[]>> {
  try {
    const supabase = getSupabaseAdminClient();
    if (postIds.length === 0) {
      return new Map();
    }

    const { data, error } = await supabase
      .from("post_media")
      .select(
        "id,post_id,media_type,file_name,file_size,sort_order,created_at,storage_bucket,object_path,upload_id"
      )
      .in("post_id", postIds)
      .order("post_id, sort_order", { ascending: true });

    if (error) {
      console.error("[post-media] getPostsMedia error:", error);
      throw new HttpError(503, "MEDIA_UNAVAILABLE", "Media temporarily unavailable");
    }

    const mediaMap = new Map<string, PostMedia[]>();
    for (const media of data || []) {
      const existing = mediaMap.get(media.post_id) || [];
      existing.push(projectMedia(media));
      mediaMap.set(media.post_id, existing);
    }

    return mediaMap;
  } catch (err) {
    console.error("[post-media] getPostsMedia exception:", err);
    throw new HttpError(503, "MEDIA_UNAVAILABLE", "Media temporarily unavailable");
  }
}

/** Explicit DTO: legacy URLs and private locator fields never cross this boundary. */
function projectMedia(row: Record<string, unknown>): PostMedia {
  return {
    id: row.id as string,
    post_id: row.post_id as string,
    media_url:
      row.storage_bucket === "media" && row.object_path && row.upload_id
        ? attachedMediaUrl(row.id as string)
        : "",
    media_type: row.media_type as "image" | "video",
    file_name: row.file_name as string | null,
    file_size: row.file_size as number | null,
    sort_order: row.sort_order as number,
    watermarked_path: null,
    created_at: row.created_at as string,
  };
}
