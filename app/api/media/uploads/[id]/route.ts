import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { MEDIA_BUCKET } from "@/lib/media-contract";
import {
  PRIVATE_MEDIA_HEADERS,
  denied,
  getOwnerUpload,
  mediaError,
  requireMediaViewer,
  streamPrivateMedia,
  unavailable,
  uploadDto,
  verifyStoredUpload,
} from "@/lib/media-server";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
export async function POST(request: NextRequest, { params }: Context) {
  try {
    const { user } = await requireMediaViewer(request, true);
    const row = await getOwnerUpload((await params).id, user.id);
    await verifyStoredUpload(row);
    const { data, error } = await getSupabaseAdminClient()
      .from("media_uploads")
      .update({ state: "ready" })
      .eq("id", row.id)
      .eq("owner_id", user.id)
      .in("state", ["pending", "ready"])
      .select("id");
    if (error) throw unavailable();
    if (data?.length !== 1) throw denied();
    return NextResponse.json(
      { success: true, media: uploadDto(row) },
      { headers: PRIVATE_MEDIA_HEADERS }
    );
  } catch (error) {
    return mediaError(error);
  }
}
export async function GET(request: NextRequest, { params }: Context) {
  try {
    const { user } = await requireMediaViewer(request, true);
    const row = await getOwnerUpload((await params).id, user.id);
    if (row.state !== "ready") throw denied();
    return await streamPrivateMedia(request, row.object_path, row.mime_type, row.file_size);
  } catch (error) {
    return mediaError(error);
  }
}
export const HEAD = GET;
export async function DELETE(request: NextRequest, { params }: Context) {
  try {
    const { user } = await requireMediaViewer(request, true);
    const row = await getOwnerUpload((await params).id, user.id, true);
    const admin = getSupabaseAdminClient();
    const { data, error } = await admin
      .from("media_uploads")
      .update({ state: "deleting" })
      .eq("id", row.id)
      .eq("owner_id", user.id)
      .in("state", ["pending", "ready", "deleting"])
      .select("id");
    if (error?.code === "GF409")
      return NextResponse.json(
        { success: false, error: "Remove this attachment from your saved draft first." },
        { status: 409, headers: PRIVATE_MEDIA_HEADERS }
      );
    if (error) throw unavailable();
    if (data?.length !== 1) throw denied();
    const { error: removeError } = await admin.storage.from(MEDIA_BUCKET).remove([row.object_path]);
    if (removeError) throw unavailable();
    const { error: deleteError } = await admin
      .from("media_uploads")
      .delete()
      .eq("id", row.id)
      .eq("state", "deleting");
    if (deleteError) throw unavailable();
    return NextResponse.json({ success: true }, { headers: PRIVATE_MEDIA_HEADERS });
  } catch (error) {
    return mediaError(error);
  }
}
