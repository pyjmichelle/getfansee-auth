# Private media delivery contract v1

Status: local implementation contract, 2026-11-26. No remote migration, bucket modification, object rotation, production deployment or payment activation is authorized by this document.

## Frozen client interface

`lib/media-contract.ts` exports `MediaFile`, `MAX_IMAGE_SIZE` (20 MiB), `MAX_VIDEO_SIZE` (200 MiB), `MAX_MEDIA_FILES` (10), allowed MIME arrays and `validateFile`. Sizes are integer bytes. Images: JPEG/PNG/WebP; videos: MP4/QuickTime. No automatic bucket enlargement. Actual isolated bucket must be independently checked before real uploads.

`MediaFile = { uploadId: UUID, url: string, type: 'image'|'video', fileName: string, fileSize: number, mimeType: string }`. `url` is `/api/media/uploads/{uploadId}` for owner preview, never a Storage read token. It is display-only; binding uses uploadId and compares declared metadata with the server record. Browser `uploadFile`/`uploadFiles` retain their signatures and return this type. Legacy URL-only submissions are rejected. UI must use `deleteFile(uploadId)` to abandon pending objects; `extractFilePathFromUrl` recognizes only same-origin pending preview paths.

1. POST `/api/media/uploads` JSON `{fileName,fileSize,mimeType}` → `{success:true,uploadId,path,token}`. Path and token are upload-only credentials for `storage.from('media').uploadToSignedUrl(path,token,file,{contentType:mimeType})`; never persist token. Server chooses `{owner}/pending/{UUID}/source.{canonical extension}`, without overwrite.
2. POST `/api/media/uploads/{uploadId}` → `{success:true,media:MediaFile}` after actual Storage metadata verification. A mismatched/missing object is a failure. Client does not return success before completion.
3. GET/HEAD `/api/media/uploads/{uploadId}` → owner-only pending media bytes. DELETE abandons unbound pending upload. Attached uploads cannot be deleted through this route.
4. POST `/api/posts` retains existing editable JSON names; mediaFiles are completed MediaFile objects. New post + attachments commit atomically in a service-only DB RPC. No media failure is reported as successful publication.
5. PUT `/api/posts/{id}` JSON `{title?,content?,mediaFiles?}` atomically changes title/content and **appends** newly completed media; omitted/empty media preserves existing attachments. Price, visibility, creator, moderation, IDs and arbitrary keys are rejected. Max 10 total. Approved post edits return review_status to pending. Existing media removal/reordering is outside v1.
6. All attached media DTOs keep existing `id,media_url,media_type,file_name,file_size,sort_order,is_locked` shape. Authorized `media_url` is `/api/media/{id}`. No refresh/expiry endpoint is needed: each byte request rechecks authorization, including Range seeks. Locked media has empty media_url and no locator/token/preview/watermark. Legacy `posts.media_url` is not served until explicitly inventoried and migrated.

## Authorization and delivery

A real session is required, including free content; this preserves existing Creator/detail access policy. Every gateway request explicitly loads viewer profile (failure/missing/banned rejects), creator eligibility (missing/noncreator/banned rejects), post (deleted rejects), geography and entitlement. Nonowner requires approved review. Owner may view pending/rejected free drafts; owner paid drafts additionally require existing age_verified KYC. Upload/pending preview requires live creator role but does not introduce KYC for free creation. All media routes remain under existing jurisdiction and age middleware and additionally enforce those checks in the handler. No test flag bypasses gateway KYC or account checks.

Responses, including failures, use private/no-store and Vary: Cookie. Stream Storage authenticated bytes server-side; never redirect or forward a Storage Location, token, key or arbitrary upstream headers. Only a single syntactically valid byte Range is forwarded; upstream 200/206/416 and content length/range/type are handled. A request already streaming cannot retract bytes already delivered; the next request rechecks current state. Gateway URLs themselves confer no access.

## Persistent fields and permissions

New private `media_uploads`: UUID id (server-generated), owner UUID FK, bucket fixed `media`, canonical object_path unique, original file_name 1–255 chars, positive integer file_size bytes bounded by MIME, MIME allowlist, state `pending|ready|attached` default pending, created_at timestamptz default now, nullable attached_post_id FK. RLS enabled, browser grants revoked; only server service role accesses. Pending paths and metadata are visible only to owner through upload APIs. No customer object is fetched by arbitrary URL.

`post_media` gains nullable storage_bucket, object_path, mime_type, upload_id (unique FK). Legacy rows remain unmigrated and fail closed. New records require the strict locator + metadata; media_url is empty (legacy NOT NULL compatibility). API projections explicitly exclude new locator columns. Service-only atomic write RPC consumes ready uploads after locking and ownership/eligibility/KYC checks. Browser post_media grants are revoked, closing direct writes and old URL reads; server DTO is the read boundary. Both 009 and 029 media Storage policies are removed; restrictive media fences deny browser SELECT/INSERT/UPDATE/DELETE even if another permissive policy exists. Avatars/verification policies are preserved. No bucket size/MIME update.

## Deployment and old bearer URL recovery

Application and schema must deploy together; absent new schema produces visible errors, never URL fallback. M1 remote authorization does not cover this migration.

Old one-year signed URLs remain valid independently of this gateway and policy changes. Separately approved recovery must: export a service-only locator inventory without publishing tokens; accept only exact configured project host + media bucket; manually review unmatched URLs; copy each approved object to fresh random canonical keys and verify checksums/metadata; atomically update locators; verify gateway access; delete old keys only after explicit approval and a rollback/retention decision; verify old bearer URLs fail including CDN behavior. Never fetch arbitrary URLs, automatically clear customer objects, or claim the gateway revoked existing tokens. Legacy rows deliberately display unavailable media until this work is approved and verified.

Upload-only provider tokens may remain valid for the provider's fixed lifetime (currently two hours); banning an owner or expiring an application ticket cannot revoke an already issued provider token. Completion, binding and preview still recheck live eligibility and reject. Orphan cleanup is a separately reviewed service job: inventory unbound objects after token lifetime plus retention grace, recheck attachment references under a lock, then delete only explicitly approved pending objects. No scheduled cleanup or customer-object deletion is enabled in this change.
