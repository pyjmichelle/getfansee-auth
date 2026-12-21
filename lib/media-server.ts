import "server-only";
import { NextRequest } from "next/server";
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

import { PRIVATE_MEDIA_HEADERS, unavailable, denied } from "./media-response";
export { PRIVATE_MEDIA_HEADERS, unavailable, denied, mediaError } from "./media-response";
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
  try {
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
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw unavailable();
  }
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
    .select("id, post_id, storage_bucket, object_path, mime_type, file_size")
    .eq("id", id)
    .maybeSingle();
  if (mediaError) throw unavailable();
  if (!media || media.storage_bucket !== MEDIA_BUCKET) throw denied();
  const { data: post, error: postError } = await admin
    .from("posts")
    .select("id, creator_id, visibility, review_status, deleted_at, archived_at")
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
    // Only the existing purchase check below can authorize an archived asset.
    if (post.archived_at != null && post.visibility !== "ppv") throw denied();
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
  return {
    path: media.object_path as string,
    mime: media.mime_type as string,
    size: media.file_size as number,
  };
}
type ByteRange = { start?: number; end?: number; suffix?: number };
function safeByteInteger(value: string): number | null {
  if (!/^\d{1,16}$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}
function parseRange(value: string): ByteRange | null {
  if (value.length > 40) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2])) return null;
  if (!match[1]) {
    const suffix = safeByteInteger(match[2]);
    return suffix !== null && suffix > 0 ? { suffix } : null;
  }
  const start = safeByteInteger(match[1]);
  const end = match[2] ? safeByteInteger(match[2]) : undefined;
  if (start === null || end === null || (end !== undefined && start > end)) return null;
  return { start, end };
}
export function validRange(range: string | null): boolean {
  return range === null || parseRange(range) !== null;
}
function validUpstreamRange(
  upstream: Response,
  range: string | null,
  expectedSize: number
): boolean {
  const lengthHeader = upstream.headers.get("content-length");
  const length = lengthHeader === null ? undefined : safeByteInteger(lengthHeader);
  if (length === null) return false;
  const contentRange = upstream.headers.get("content-range");
  if (upstream.status === 200) return contentRange === null && length === expectedSize;
  if (!range) return false;
  const requested = parseRange(range);
  if (!requested) return false;
  if (upstream.status === 416) {
    const match = /^bytes \*\/(\d{1,16})$/.exec(contentRange ?? "");
    const total = match ? safeByteInteger(match[1]) : null;
    return (
      total === expectedSize &&
      (total === 0 || (requested.start !== undefined && requested.start >= total))
    );
  }
  const match = /^bytes (\d{1,16})-(\d{1,16})\/(\d{1,16})$/.exec(contentRange ?? "");
  if (!match) return false;
  const start = safeByteInteger(match[1]);
  const end = safeByteInteger(match[2]);
  const total = safeByteInteger(match[3]);
  if (
    start === null ||
    end === null ||
    total === null ||
    start > end ||
    end >= total ||
    total !== expectedSize
  )
    return false;
  const expectedStart =
    requested.suffix !== undefined ? Math.max(0, total - requested.suffix) : requested.start;
  const expectedEnd =
    requested.suffix !== undefined || requested.end === undefined
      ? total - 1
      : Math.min(requested.end, total - 1);
  return (
    start === expectedStart &&
    end === expectedEnd &&
    (length === undefined || length === end - start + 1)
  );
}
/** Stream from a server-only short signed URL. Never send it to the client. */
export async function streamPrivateMedia(
  request: NextRequest,
  path: string,
  mime: string,
  expectedSize: number
): Promise<Response> {
  if (!Number.isSafeInteger(expectedSize) || expectedSize <= 0) throw unavailable();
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
  if (
    ![200, 206, 416].includes(upstream.status) ||
    !validUpstreamRange(upstream, range, expectedSize)
  ) {
    await upstream.body?.cancel();
    throw unavailable();
  }
  if (upstream.status === 416) {
    await upstream.body?.cancel();
    const headers = new Headers(PRIVATE_MEDIA_HEADERS);
    headers.set("Content-Range", upstream.headers.get("content-range")!);
    return new Response(null, { status: 416, headers });
  }
  const headers = new Headers(PRIVATE_MEDIA_HEADERS);
  headers.set("Content-Type", mime);
  headers.set("Accept-Ranges", "bytes");
  for (const name of ["content-length", "content-range"]) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (request.method === "HEAD") await upstream.body?.cancel();
  return new Response(request.method === "HEAD" ? null : upstream.body, {
    status: upstream.status,
    headers,
  });
}
