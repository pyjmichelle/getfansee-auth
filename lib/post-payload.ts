import { HttpError } from "./http-errors";
import {
  MAX_MEDIA_FILES,
  type MediaFile,
  UUID_RE,
  validateFile,
  pendingMediaUrl,
} from "./media-contract";
const bad = () => new HttpError(400, "INVALID_POST", "Invalid post fields");
export function parsePostPayload(value: unknown, edit = false) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw bad();
  const body = value as Record<string, unknown>;
  const keys = edit
    ? ["title", "content", "mediaFiles"]
    : [
        "title",
        "content",
        "mediaFiles",
        "visibility",
        "priceCents",
        "previewEnabled",
        "watermarkEnabled",
      ];
  if (Object.keys(body).some((key) => !keys.includes(key))) throw bad();
  if (body.title !== undefined && (typeof body.title !== "string" || body.title.length > 500))
    throw bad();
  if (
    (body.content !== undefined || !edit) &&
    (typeof body.content !== "string" || !body.content.trim() || body.content.length > 10000)
  )
    throw bad();
  if (!edit && !["free", "subscribers", "ppv"].includes(body.visibility as string)) throw bad();
  if (
    body.priceCents !== undefined &&
    (!Number.isSafeInteger(body.priceCents) ||
      (body.priceCents as number) < 0 ||
      (body.priceCents as number) > 2147483647)
  )
    throw bad();
  if (
    !edit &&
    body.visibility === "ppv" &&
    !(typeof body.priceCents === "number" && body.priceCents > 0)
  )
    throw bad();
  for (const key of ["previewEnabled", "watermarkEnabled"])
    if (body[key] !== undefined && typeof body[key] !== "boolean") throw bad();
  if (body.mediaFiles !== undefined) {
    if (!Array.isArray(body.mediaFiles) || body.mediaFiles.length > MAX_MEDIA_FILES) throw bad();
    for (const file of body.mediaFiles) {
      if (
        !file ||
        typeof file !== "object" ||
        !UUID_RE.test(file.uploadId) ||
        file.url !== pendingMediaUrl(file.uploadId) ||
        typeof file.fileName !== "string" ||
        !file.fileName.trim() ||
        file.fileName.length > 255 ||
        !validateFile({ type: file.mimeType, size: file.fileSize }).valid ||
        file.type !== (file.mimeType.startsWith("image/") ? "image" : "video")
      )
        throw bad();
    }
  }
  return body as {
    title?: string;
    content: string;
    mediaFiles?: MediaFile[];
    visibility: "free" | "subscribers" | "ppv";
    priceCents?: number;
    previewEnabled?: boolean;
    watermarkEnabled?: boolean;
  };
}
