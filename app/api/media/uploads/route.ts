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
    const body = await request.json();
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
