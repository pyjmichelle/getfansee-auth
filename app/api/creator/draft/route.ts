import type { NextRequest } from "next/server";
import { requireMediaViewer } from "@/lib/media-server";
import { mediaError, privateMediaJson } from "@/lib/media-response";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { deleteCreatorDraft, parseCreatorDraft, saveCreatorDraft } from "@/lib/creator-draft";

async function draft(request: NextRequest, action: "read" | "save" | "delete") {
  try {
    const { user } = await requireMediaViewer(request, true);
    if (request.headers.get("X-Expected-User-Id") !== user.id)
      return privateMediaJson({ error: "Account changed" }, { status: 409 });

    let version: string | null = null;
    let payload: Omit<ReturnType<typeof saveCreatorDraft.parse>, "version"> | null = null;
    if (action === "save") {
      const input = saveCreatorDraft.safeParse(await request.json());
      if (!input.success) return privateMediaJson({ error: "Invalid draft" }, { status: 400 });
      const { version: expected, ...fields } = input.data;
      version = expected;
      payload = fields;
    } else if (action === "delete") {
      const input = deleteCreatorDraft.safeParse(await request.json());
      if (!input.success) return privateMediaJson({ error: "Invalid version" }, { status: 400 });
      version = input.data.version;
    }

    const { data, error } = await getSupabaseAdminClient().rpc("creator_post_draft", {
      p_owner: user.id,
      p_action: action,
      p_version: version,
      p_payload: payload,
    });
    if (error?.code === "GF422")
      return privateMediaJson({ error: "Draft media unavailable" }, { status: 422 });
    if (error?.code === "GF409")
      return privateMediaJson({ error: "Draft changed. Reload before editing." }, { status: 409 });
    if (error?.code === "GF403")
      return privateMediaJson({ error: "Creator access required" }, { status: 403 });
    if (error) throw error;
    if (action === "delete") {
      if (data !== true) throw new Error("Missing draft deletion receipt");
      return privateMediaJson({ success: true });
    }
    const result = action === "read" && data === null ? null : parseCreatorDraft(data);
    if (action === "save") {
      const uploads = payload?.uploadIds ?? [];
      const saved = result?.mediaFiles ?? [];
      if (uploads.length !== saved.length || uploads.some((id, i) => id !== saved[i].uploadId))
        throw new Error("Draft media receipt mismatch");
    }
    return privateMediaJson({ draft: result });
  } catch (error) {
    return mediaError(error);
  }
}

export const GET = (request: NextRequest) => draft(request, "read");
export const PUT = (request: NextRequest) => draft(request, "save");
export const DELETE = (request: NextRequest) => draft(request, "delete");
