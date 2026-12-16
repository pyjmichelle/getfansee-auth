import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { MEDIA_BUCKET, validateFile } from "@/lib/media-contract";
import { HttpError } from "@/lib/http-errors";
import {
  PRIVATE_MEDIA_HEADERS,
  mediaError,
  requireMediaViewer,
  unavailable,
} from "@/lib/media-server";
export const dynamic = "force-dynamic";
export async function POST(request: NextRequest) {
  try {
    const { user } = await requireMediaViewer(request, true);
    const expected = request.headers.get("X-Expected-User-Id");
    if (expected !== null && expected !== user.id)
      throw new HttpError(409, "ACCOUNT_CHANGED", "Upload owner changed");
    // Bound chunked and Content-Length requests before parsing untrusted JSON.
    const reader = request.body?.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    if (reader) {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          length += value.byteLength;
          if (length > 4096) {
            await reader.cancel();
            throw new HttpError(413, "UPLOAD_REQUEST_TOO_LARGE", "Upload request is too large");
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const body = JSON.parse(new TextDecoder().decode(bytes));
    if (
      !body ||
      typeof body.fileName !== "string" ||
      !body.fileName.trim() ||
      body.fileName.length > 255 ||
      !validateFile({ type: body.mimeType, size: body.fileSize }).valid
    )
      throw new HttpError(400, "INVALID_MEDIA", "Invalid media metadata");
    const extensions: Record<string, string> = {
      "image/jpeg": "jpg",
      "image/png": "png",
      "image/webp": "webp",
      "video/mp4": "mp4",
      "video/quicktime": "mov",
    };
    const id = crypto.randomUUID();
    const path = `${user.id}/pending/${id}/source.${extensions[body.mimeType]}`;
    const admin = getSupabaseAdminClient();
    // Charge before any provider signing; failures and abandonment do not refund this budget.
    const { data: retryAfter, error: budgetError } = await admin.rpc(
      "reserve_media_upload_issuance",
      {
        p_owner: user.id,
        p_size: body.fileSize,
      }
    );
    if (budgetError || !Number.isSafeInteger(retryAfter) || retryAfter < 0 || retryAfter > 3600)
      throw unavailable();
    if (retryAfter > 0)
      return NextResponse.json(
        {
          success: false,
          code: "UPLOAD_LIMIT_REACHED",
          error: "Upload limit reached. Please try again later.",
        },
        { status: 429, headers: { ...PRIVATE_MEDIA_HEADERS, "Retry-After": String(retryAfter) } }
      );
    const { error } = await admin.from("media_uploads").insert({
      id,
      owner_id: user.id,
      object_path: path,
      file_name: body.fileName,
      file_size: body.fileSize,
      mime_type: body.mimeType,
    });
    if (error) throw unavailable();
    const { data, error: signError } = await admin.storage
      .from(MEDIA_BUCKET)
      .createSignedUploadUrl(path, { upsert: false });
    if (signError || !data) throw unavailable();
    return NextResponse.json(
      { success: true, uploadId: id, path, token: data.token },
      { headers: PRIVATE_MEDIA_HEADERS }
    );
  } catch (error) {
    return mediaError(error);
  }
}
