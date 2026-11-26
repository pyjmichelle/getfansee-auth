import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "./auth-server";
import { getSupabaseAdminClient } from "./supabase-admin";
import { HttpError } from "./http-errors";
import { getRequestGeo, getRequestJurisdiction } from "./compliance/request-geo";
import { requiresVerifiedAssurance } from "./compliance/jurisdictions";
import {
  AGE_ASSURANCE_COOKIE,
  getAssuranceSecret,
  methodSatisfiesJurisdiction,
  verifyAssuranceToken,
} from "./compliance/assurance-token";
import { isCountryBlocked } from "./geo-utils";
import { resolveSubscriptionUserColumn } from "./subscriptions";
import {
  MEDIA_BUCKET,
  UUID_RE,
  isCanonicalMediaPath,
  pendingMediaUrl,
  validateFile,
  type MediaFile,
} from "./media-contract";

export const PRIVATE_MEDIA_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  Vary: "Cookie",
  "X-Content-Type-Options": "nosniff",
};
export const unavailable = () =>
  new HttpError(503, "MEDIA_UNAVAILABLE", "Media temporarily unavailable");
export const denied = () => new HttpError(404, "MEDIA_NOT_FOUND", "Media unavailable");
export function mediaError(error: unknown): NextResponse {
  const safe = error instanceof HttpError ? error : unavailable();
  return NextResponse.json(
    { success: false, error: safe.message, code: safe.code },
    { status: safe.status, headers: PRIVATE_MEDIA_HEADERS }
  );
}
export async function enforceMediaCompliance(request: NextRequest): Promise<void> {
  const jurisdiction = getRequestJurisdiction(request.headers);
  if (jurisdiction.tier === "blocked")
    throw new HttpError(451, "REGION_BLOCKED", "Not available in your region");
  if (
    process.env.AGE_ASSURANCE_ENABLED === "true" &&
    requiresVerifiedAssurance(jurisdiction.tier)
  ) {
    const secret = getAssuranceSecret();
    const payload = secret
      ? await verifyAssuranceToken(request.cookies.get(AGE_ASSURANCE_COOKIE)?.value, secret)
      : null;
    if (!payload || !methodSatisfiesJurisdiction(payload.m, jurisdiction))
      throw new HttpError(403, "AGE_REQUIRED", "Age verification required");
  }
}
export async function requireMediaViewer(request?: NextRequest, creatorOnly = false) {
  if (request) await enforceMediaCompliance(request);
  const user = await getCurrentUser();
  if (!user) throw new HttpError(401, "UNAUTHORIZED", "Authentication required");
  const { data: profile, error } = await getSupabaseAdminClient()
    .from("profiles")
    .select("id, role, is_banned, age_verified")
    .eq("id", user.id)
    .single();
  if (error) throw unavailable();
  if (!profile || profile.is_banned !== false || (creatorOnly && profile.role !== "creator"))
    throw denied();
  return { user, profile };
}
export type UploadRow = {
  id: string;
  owner_id: string;
  storage_bucket: string;
  object_path: string;
  file_name: string;
  file_size: number;
  mime_type: string;
  state: "pending" | "ready" | "attached" | "deleting";
  expires_at: string;
};
export function uploadDto(row: UploadRow): MediaFile {
  return {
    uploadId: row.id,
    url: pendingMediaUrl(row.id),
    type: row.mime_type.startsWith("image/") ? "image" : "video",
    fileName: row.file_name,
    fileSize: row.file_size,
    mimeType: row.mime_type,
  };
}
export async function getOwnerUpload(
  id: string,
  owner: string,
  allowDeleting = false
): Promise<UploadRow> {
  if (!UUID_RE.test(id)) throw denied();
  const { data, error } = await getSupabaseAdminClient()
    .from("media_uploads")
    .select("*")
    .eq("id", id)
    .eq("owner_id", owner)
    .maybeSingle();
  if (error) throw unavailable();
  if (
    !data ||
    !(allowDeleting ? ["pending", "ready", "deleting"] : ["pending", "ready"]).includes(
      data.state
    ) ||
    (!allowDeleting && Date.parse(data.expires_at) <= Date.now())
  )
    throw denied();
  if (data.storage_bucket !== MEDIA_BUCKET || !isCanonicalMediaPath(data.object_path, owner))
    throw denied();
  return data as UploadRow;
}
export async function verifyStoredUpload(row: UploadRow): Promise<void> {
  const { data, error } = await getSupabaseAdminClient()
    .storage.from(MEDIA_BUCKET)
    .info(row.object_path);
  if (error || !data) throw unavailable();
  if (
    data.size !== row.file_size ||
    data.contentType !== row.mime_type ||
    !validateFile({ type: data.contentType ?? "", size: data.size ?? 0 }).valid
  )
    throw new HttpError(400, "INVALID_MEDIA", "Uploaded file metadata does not match");
}
/** No client locator or remote URL is accepted by this resolver. */
export async function authorizeAttachedMedia(id: string, request: NextRequest) {
  const { user, profile } = await requireMediaViewer(request);
  if (!UUID_RE.test(id)) throw denied();
  const admin = getSupabaseAdminClient();
  const { data: media, error: mediaError } = await admin
    .from("post_media")
    .select("id, post_id, storage_bucket, object_path, mime_type")
    .eq("id", id)
    .maybeSingle();
  if (mediaError) throw unavailable();
  if (!media || media.storage_bucket !== MEDIA_BUCKET) throw denied();
  const { data: post, error: postError } = await admin
    .from("posts")
    .select("id, creator_id, visibility, review_status, deleted_at")
    .eq("id", media.post_id)
    .maybeSingle();
  if (postError) throw unavailable();
  if (!post || post.deleted_at || !isCanonicalMediaPath(media.object_path ?? "", post.creator_id))
    throw denied();
  const { data: creator, error: creatorError } = await admin
    .from("public_creator_profiles")
    .select("id, blocked_countries")
    .eq("id", post.creator_id)
    .maybeSingle();
  if (creatorError) throw unavailable();
  if (
    !creator ||
    isCountryBlocked(creator.blocked_countries, getRequestGeo(request.headers).country)
  )
    throw denied();
  if (user.id === post.creator_id) {
    if (profile.role !== "creator" || (post.visibility !== "free" && profile.age_verified !== true))
      throw denied();
  } else {
    if (post.review_status !== "approved") throw denied();
    if (post.visibility === "subscribers") {
      const column = await resolveSubscriptionUserColumn(admin);
      const { data, error } = await admin
        .from("subscriptions")
        .select("id")
        .eq(column, user.id)
        .eq("creator_id", post.creator_id)
        .in("status", ["active", "canceled"])
        .gt("current_period_end", new Date().toISOString())
        .limit(1);
      if (error) throw unavailable();
      if (!data?.length) throw denied();
    } else if (post.visibility === "ppv") {
      const { data, error } = await admin
        .from("purchases")
        .select("id")
        .eq("fan_id", user.id)
        .eq("post_id", post.id)
        .limit(1);
      if (error) throw unavailable();
      if (!data?.length) throw denied();
    } else if (post.visibility !== "free") throw denied();
  }
  return { path: media.object_path as string, mime: media.mime_type as string };
}
export function validRange(range: string | null): boolean {
  return range === null || /^bytes=(?:\d+-\d*|-\d+)$/.test(range);
}
/** Stream from a server-only short signed URL. Never send it to the client. */
export async function streamPrivateMedia(
  request: NextRequest,
  path: string,
  mime: string
): Promise<Response> {
  if (!validRange(request.headers.get("range")))
    return new Response(null, { status: 416, headers: PRIVATE_MEDIA_HEADERS });
  const { data, error } = await getSupabaseAdminClient()
    .storage.from(MEDIA_BUCKET)
    .createSignedUrl(path, 30);
  if (error || !data) throw unavailable();
  const url = new URL(data.signedUrl);
  const expectedOrigin = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin;
  if (url.origin !== expectedOrigin || !url.pathname.startsWith("/storage/v1/object/sign/media/"))
    throw unavailable();
  const range = request.headers.get("range");
  const upstream = await fetch(url, {
    method: request.method === "HEAD" ? "HEAD" : "GET",
    headers: range ? { Range: range } : {},
    cache: "no-store",
    redirect: "error",
    signal: request.signal,
  });
  if (![200, 206, 416].includes(upstream.status)) {
    await upstream.body?.cancel();
    throw unavailable();
  }
  const headers = new Headers(PRIVATE_MEDIA_HEADERS);
  headers.set("Content-Type", mime);
  headers.set("Accept-Ranges", "bytes");
  for (const name of ["content-length", "content-range"]) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(request.method === "HEAD" ? null : upstream.body, {
    status: upstream.status,
    headers,
  });
}
