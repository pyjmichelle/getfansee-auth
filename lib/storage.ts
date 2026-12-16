"use client";

/**
 * Storage upload utilities
 * Phase 2: Real content upload and basic content protection
 */

import { getSupabaseBrowserClient } from "./supabase-browser";

const supabase = getSupabaseBrowserClient();

export type UploadProgress = {
  loaded: number;
  total: number;
  percentage: number;
};

export type { MediaFile } from "./media-contract";
import {
  type MediaFile,
  validateFile,
  ALLOWED_IMAGE_TYPES,
  MAX_IMAGE_SIZE,
} from "./media-contract";
export { validateFile } from "./media-contract";

async function uploadRequest(url: string, init: RequestInit): Promise<Record<string, unknown>> {
  const response = await fetch(url, { ...init, cache: "no-store" });
  const body = await response.json();
  if (!response.ok || !body.success)
    throw new Error(body.message || body.error || "Media upload failed");
  return body;
}

type UploadScope = { owner: string; signal: AbortSignal };

export async function uploadFile(
  file: File,
  _postId?: string,
  _mediaId?: string,
  _onProgress?: (progress: UploadProgress) => void,
  scope?: UploadScope
): Promise<MediaFile> {
  scope?.signal.throwIfAborted();
  const validation = validateFile(file);
  if (!validation.valid) throw new Error(validation.error);
  const ticket = await uploadRequest("/api/media/uploads", {
    method: "POST",
    signal: scope?.signal,
    headers: {
      "Content-Type": "application/json",
      ...(scope ? { "X-Expected-User-Id": scope.owner } : {}),
    },
    body: JSON.stringify({ fileName: file.name, fileSize: file.size, mimeType: file.type }),
  });
  try {
    scope?.signal.throwIfAborted();
    const { error } = await supabase.storage
      .from("media")
      .uploadToSignedUrl(ticket.path as string, ticket.token as string, file, {
        contentType: file.type,
        cacheControl: "0",
      });
    if (error) throw new Error("Storage upload failed");
    scope?.signal.throwIfAborted();
    const completed = await uploadRequest(`/api/media/uploads/${ticket.uploadId}`, {
      method: "POST",
      signal: scope?.signal,
    });
    scope?.signal.throwIfAborted();
    return completed.media as MediaFile;
  } catch (error) {
    await deleteFile(ticket.uploadId as string);
    throw error;
  }
}

export async function uploadFiles(
  files: File[],
  postId?: string,
  onProgress?: (fileIndex: number, progress: UploadProgress) => void,
  scope?: UploadScope
): Promise<MediaFile[]> {
  const results: MediaFile[] = [];
  try {
    for (const [index, file] of files.entries()) {
      results.push(
        await uploadFile(
          file,
          postId,
          undefined,
          (progress) => onProgress?.(index, progress),
          scope
        )
      );
    }
    return results;
  } catch (error) {
    await Promise.allSettled(results.map((file) => deleteFile(file.uploadId)));
    throw error;
  }
}

/**
 * Upload avatar to Supabase Storage
 * @param file Avatar image file
 * @param userId User ID
 * @returns Public avatar URL
 */
export async function uploadAvatar(
  file: File,
  userId: string,
  _onProgress?: (progress: UploadProgress) => void
): Promise<string> {
  try {
    if (!(ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.type)) {
      throw new Error(`Unsupported file type: ${file.type}. Supported formats: jpg, png, webp`);
    }

    if (file.size > MAX_IMAGE_SIZE) {
      const maxSizeMB = (MAX_IMAGE_SIZE / 1024 / 1024).toFixed(0);
      const fileSizeMB = (file.size / 1024 / 1024).toFixed(2);
      throw new Error(`File too large: ${fileSizeMB} MB (max ${maxSizeMB} MB)`);
    }

    // Path: userId/timestamp-uuid.ext
    const now = new Date();
    const timestamp = now.getTime();
    const fileExt = file.name.split(".").pop()?.toLowerCase() || "jpg";
    const uuid = crypto.randomUUID();
    const filePath = `${userId}/${timestamp}-${uuid}.${fileExt}`;

    const { data: _data, error } = await supabase.storage.from("avatars").upload(filePath, file, {
      cacheControl: "3600",
      upsert: false,
    });

    if (error) {
      console.error("[storage] uploadAvatar error:", error);
      if (error.message?.toLowerCase().includes("bucket not found")) {
        throw new Error(
          "Storage not configured. Please run: pnpm tsx scripts/setup-storage-buckets.ts"
        );
      }
      throw new Error(`Upload failed: ${error.message}`);
    }

    // 获取公共 URL
    const {
      data: { publicUrl },
    } = supabase.storage.from("avatars").getPublicUrl(filePath);

    return publicUrl;
  } catch (err: unknown) {
    console.error("[storage] uploadAvatar exception:", err);
    throw err;
  }
}

/**
 * Delete a file from storage
 * @param filePath File path relative to bucket
 */
export async function deleteFile(uploadId: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(uploadId)) return false;
  try {
    await uploadRequest(`/api/media/uploads/${uploadId}`, { method: "DELETE" });
    return true;
  } catch {
    return false;
  }
}

/** Only controlled owner preview URLs can identify pending uploads for cleanup. */
export function extractFilePathFromUrl(url: string): string | null {
  const match = url.match(/^\/api\/media\/uploads\/([0-9a-f-]{36})$/i);
  return match?.[1] ?? null;
}
