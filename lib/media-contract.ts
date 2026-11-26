/** Shared public upload contract. Never put service credentials or read tokens here. */
export const MEDIA_BUCKET = "media" as const;
export const MAX_IMAGE_SIZE = 20 * 1024 * 1024;
export const MAX_VIDEO_SIZE = 200 * 1024 * 1024;
export const MAX_MEDIA_FILES = 10;
export const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const ALLOWED_VIDEO_TYPES = ["video/mp4", "video/quicktime"] as const;
export type MediaFile = {
  uploadId: string;
  url: string;
  type: "image" | "video";
  fileName: string;
  fileSize: number;
  mimeType: string;
};
export function validateFile(file: { type: string; size: number }): {
  valid: boolean;
  error?: string;
} {
  const image = (ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.type);
  const video = (ALLOWED_VIDEO_TYPES as readonly string[]).includes(file.type);
  if (!image && !video) return { valid: false, error: "Unsupported file type" };
  if (!Number.isSafeInteger(file.size) || file.size <= 0)
    return { valid: false, error: "Invalid file size" };
  const max = image ? MAX_IMAGE_SIZE : MAX_VIDEO_SIZE;
  return file.size <= max
    ? { valid: true }
    : { valid: false, error: `File too large (max ${max / 1024 / 1024} MiB)` };
}
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const pendingMediaUrl = (id: string) => `/api/media/uploads/${id}`;
export const attachedMediaUrl = (id: string) => `/api/media/${id}`;
export function isCanonicalMediaPath(path: string, ownerId: string): boolean {
  return (
    UUID_RE.test(ownerId) &&
    new RegExp(`^${ownerId}/pending/[0-9a-f-]{36}/source\\.(jpg|png|webp|mp4|mov)$`, "i").test(
      path
    ) &&
    UUID_RE.test(path.split("/")[2] ?? "")
  );
}
