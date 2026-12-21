import type { NextRequest } from "next/server";
import { z } from "zod";
import { HttpError } from "@/lib/http-errors";
import { requireMediaViewer } from "@/lib/media-server";
import { mediaError, privateMediaJson } from "@/lib/media-response";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";

const uuid = z.string().uuid();
const command = z.object({ action: z.enum(["archive", "restore"]), version: uuid }).strict();
const receipt = z.object({
  archive_version: uuid,
  archived_at: z.string().datetime({ offset: true }).nullable(),
});

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { user } = await requireMediaViewer(request, true);
    if (request.headers.get("X-Expected-User-Id") !== user.id)
      throw new HttpError(409, "ACCOUNT_CHANGED", "Account changed");
    const post = uuid.safeParse((await params).id);
    const input = command.safeParse(await request.json());
    if (!post.success || !input.success)
      throw new HttpError(400, "INVALID_ARCHIVE_COMMAND", "Invalid archive request");

    const { action, version } = input.data;
    const { data, error } = await getSupabaseAdminClient().rpc("set_post_archive", {
      p_owner: user.id,
      p_post: post.data,
      p_action: action,
      p_version: version,
    });
    if (error?.code === "GF404") throw new HttpError(404, "POST_UNAVAILABLE", "Post unavailable");
    if (error?.code === "GF409")
      throw new HttpError(409, "POST_CHANGED", "Reload your library before trying again.");
    const result = receipt.safeParse(data);
    if (
      error ||
      !result.success ||
      result.data.archive_version.toLowerCase() === version.toLowerCase() ||
      (action === "archive") !== (result.data.archived_at !== null)
    )
      throw new HttpError(
        503,
        "ARCHIVE_UNAVAILABLE",
        "Could not confirm the change. Reload your library."
      );
    return privateMediaJson({ success: true, ...result.data });
  } catch (error) {
    return mediaError(error);
  }
}
