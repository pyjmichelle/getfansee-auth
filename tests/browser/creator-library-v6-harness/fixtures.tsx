import {
  MultiMediaUpload as RealUpload,
  type MultiMediaUploadProps,
} from "../../../components/multi-media-upload";
import { createContext, useContext, type ComponentProps } from "react";
export const creatorId = "11111111-1111-4111-8111-111111111111";
export const secondId = "22222222-2222-4222-8222-222222222222";
export const identities = {
  creator: {
    authenticated: true,
    user: { id: creatorId, email: "fixture@example.invalid" },
    profile: { role: "creator", display_name: "Fixture Creator", avatar_url: null },
  },
  second: {
    authenticated: true,
    user: { id: secondId, email: "second@example.invalid" },
    profile: { role: "creator", display_name: "Second Creator", avatar_url: null },
  },
  fan: {
    authenticated: true,
    user: { id: creatorId, email: "fixture@example.invalid" },
    profile: { role: "fan", display_name: "Fixture Fan", avatar_url: null },
  },
  guest: { authenticated: false, user: null, profile: null },
};
export const AuthFixture = createContext(
  identities.creator as (typeof identities)[keyof typeof identities]
);
export const useAuth = () => useContext(AuthFixture);
const router = {
  replace: (url: string) => window.libraryFixture.routes.push(url),
  push: (url: string) => window.libraryFixture.routes.push(url),
  prefetch: () => undefined,
};
export const useRouter = () => router;
export const usePathname = () => "/creator/studio/post/list";
export const useSkeletonMetric = () => undefined;
export const useWalletBalance = () => ({ balanceDollars: 0, isLoading: false });
export async function signOut() {
  window.libraryFixture.routes.push("sign-out");
}
export default function Link({
  prefetch: _prefetch,
  ...props
}: ComponentProps<"a"> & { prefetch?: boolean }) {
  return <a {...props} />;
}

type Fixture = {
  paged?: boolean;
  archiveMode?: "success" | "conflict" | "hold" | "bad-receipt";
  draftMode?: "media" | "missing" | "new" | "saved" | "conflict" | "stale" | "hold";
  draftBody?: Record<string, unknown>;
  remount?: () => void;
  editor?: boolean;
  realUpload?: boolean;
  receipt?: string;
  listStatus: number;
  deleteStatus: number;
  deleteSuccess: boolean;
  empty: boolean;
  malformed: boolean;
  holdList: boolean;
  holdDelete: boolean;
  owner: string;
  requests: { path: string; method: string; owner: string }[];
  unknownRequests: { path: string; method: string }[];
  routes: string[];
  releases: (() => void)[];
  switchIdentity?: (identity: keyof typeof identities) => void;
  exports: string[];
};
declare global {
  interface Window {
    libraryFixture: Fixture;
    libraryConfig?: Partial<Fixture> & { identity?: keyof typeof identities };
  }
}
export function installTransport() {
  const fixture: Fixture = {
    listStatus: 200,
    deleteStatus: 200,
    deleteSuccess: true,
    empty: false,
    malformed: false,
    holdList: false,
    holdDelete: false,
    owner: creatorId,
    requests: [],
    unknownRequests: [],
    routes: [],
    releases: [],
    exports: [],
    ...window.libraryConfig,
  };
  window.libraryFixture = fixture;
  const deleted = new Set<string>();
  let archiveFields: { archive_version: string; archived_at: string | null } = {
    archive_version: creatorId,
    archived_at: null,
  };
  const originalCreateUrl = URL.createObjectURL;
  URL.createObjectURL = (blob) => {
    if (blob instanceof Blob) void blob.text().then((text) => fixture.exports.push(text));
    return originalCreateUrl(blob);
  };
  window.fetch = async (input, init) => {
    const path = input instanceof Request ? input.url : String(input);
    const method = init?.method || (input instanceof Request ? input.method : "GET");
    const owner = fixture.owner;
    if (fixture.editor && path === "/api/tags?category=content" && method === "GET") {
      return Response.json({
        success: true,
        tags: [{ id: secondId, name: "Travel", slug: "travel", category: "content" }],
      });
    }
    fixture.requests.push({ path, method, owner });
    if (
      fixture.draftMode &&
      path === "/api/creator/draft" &&
      new Headers(init?.headers).get("X-Expected-User-Id") === owner
    ) {
      if (method === "GET") {
        if (fixture.draftMode === "hold")
          await new Promise<void>((resolve) => fixture.releases.push(resolve));
        return Response.json({
          draft: fixture.draftBody || {
            version: fixture.draftMode === "stale" ? creatorId : secondId,
            ...(fixture.draftMode === "media" ? { mediaFiles: [attachment] } : {}),
            title: "My private copy",
            content: "Sensitive text",
            visibility: "ppv",
            priceCents: 1234,
            previewEnabled: false,
            watermarkEnabled: true,
            tagIds: [secondId],
          },
        });
      }
      const input = JSON.parse(String(init?.body));
      if (method === "PUT" && fixture.draftMode === "conflict")
        return Response.json({}, { status: 409 });
      if (method === "PUT" && input.version === (fixture.draftBody?.version ?? null)) {
        const { uploadIds, ...fields } = input;
        if (fixture.draftMode === "missing" && uploadIds?.length)
          return Response.json({}, { status: 422 });
        if (!Array.isArray(uploadIds) || uploadIds.some((id) => id !== creatorId))
          throw Error("Unexpected attachment IDs");
        fixture.draftBody = {
          ...fields,
          version: input.version === null ? secondId : creatorId,
          ...(uploadIds.length ? { mediaFiles: [attachment] } : {}),
        };
        return Response.json({ draft: fixture.draftBody });
      }
      if (method === "DELETE" && input.version === secondId)
        return Response.json({ success: true });
    }
    if (fixture.editor && path === "/api/posts" && method === "POST" && init?.body) {
      const headers = new Headers(init.headers);
      if (headers.get("X-Expected-User-Id") !== owner || !headers.get("Idempotency-Key"))
        throw Error("invalid submission");
      await new Promise<void>((resolve) => fixture.releases.push(resolve));
      // Simulate an already committed server response even if the client aborted.
      return Response.json({ success: true, postId: secondId });
    }
    if (
      fixture.archiveMode &&
      path === "/api/posts/paid/archive" &&
      method === "POST" &&
      new Headers(init?.headers).get("X-Expected-User-Id") === creatorId &&
      owner === creatorId
    ) {
      const input = JSON.parse(String(init?.body));
      const restore = archiveFields.archived_at !== null;
      if (
        input.action !== (restore ? "restore" : "archive") ||
        input.version !== archiveFields.archive_version
      )
        throw Error("Bad archive request");
      if (fixture.archiveMode === "conflict" && archiveFields.archive_version === creatorId) {
        archiveFields.archive_version = "55555555-5555-4555-8555-555555555555";
        return Response.json({ success: false }, { status: 409 });
      }
      if (fixture.archiveMode === "bad-receipt") return Response.json({ success: true });
      if (fixture.archiveMode === "hold")
        await new Promise<void>((resolve) => fixture.releases.push(resolve));
      archiveFields = {
        archive_version: restore
          ? "33333333-3333-4333-8333-333333333333"
          : "44444444-4444-4444-8444-444444444444",
        archived_at: restore ? null : "2026-12-21T12:00:00Z",
      };
      return Response.json({ success: true, ...archiveFields });
    }
    const bodyAbsent = init?.body == null && !(input instanceof Request && input.body);
    if (fixture.receipt && path === "/api/posts/" + secondId && method === "GET" && bodyAbsent) {
      return Response.json(
        {
          success: true,
          canView: true,
          post: { id: secondId, creator_id: creatorId, review_status: fixture.receipt },
        },
        { status: fixture.listStatus }
      );
    }
    const cursor = "2026-12-01T00:00:00.123456Z|" + secondId;
    const secondPage = path === "/api/posts/creator?" + new URLSearchParams({ paged: "1", cursor });
    const valid =
      bodyAbsent &&
      (((path === "/api/posts/creator?paged=1" || (fixture.paged && secondPage)) &&
        method === "GET" &&
        new Headers(init?.headers).get("X-Expected-User-Id") === owner) ||
        (path === "/api/posts/paid/delete" && method === "DELETE"));
    if (!valid) {
      fixture.unknownRequests.push({ path, method });
      throw new Error(`Unexpected fixture request: ${method} ${path}`);
    }
    const listStatus = fixture.listStatus,
      deleteStatus = fixture.deleteStatus;
    const deleteSuccess = fixture.deleteSuccess,
      malformed = fixture.malformed,
      empty = fixture.empty;
    if ((method === "GET" && fixture.holdList) || (method === "DELETE" && fixture.holdDelete))
      await new Promise<void>((resolve) => fixture.releases.push(resolve));
    if (method === "DELETE") {
      if (deleteStatus === 200 && deleteSuccess) deleted.add("paid");
      return Response.json({ success: deleteSuccess }, { status: deleteStatus });
    }
    const post = {
      creator_id: owner,
      content: "Fixture content",
      created_at: "2026-12-01T00:00:00Z",
      media: [],
    };
    const posts =
      owner === secondId
        ? [
            {
              ...post,
              id: "second",
              title: "Second account post",
              visibility: "free",
              likes_count: 0,
            },
          ]
        : [
            {
              ...post,
              id: "paid",
              title: "Paid portrait",
              review_status: fixture.archiveMode ? "approved" : "pending",
              ...(fixture.archiveMode ? archiveFields : {}),
              visibility: "ppv",
              price_cents: 550,
              likes_count: 0,
            },
            {
              ...post,
              id: "zero",
              title: "Zero price",
              review_status: "rejected",
              visibility: "ppv",
              price_cents: 0,
              likes_count: 0,
            },
            {
              ...post,
              id: "unknown",
              title: "Unknown price",
              visibility: "ppv",
              price_cents: null,
              likes_count: null,
              created_at: "invalid",
              media: [{ media_url: "https://legacy.invalid/secret.jpg", media_type: "image" }],
            },
            {
              ...post,
              id: "subscriber",
              title: "Subscriber post",
              review_status: "approved",
              visibility: "subscribers",
              likes_count: 2,
            },
            {
              ...post,
              id: "free",
              title: '=HYPERLINK("https://untrusted.invalid")',
              visibility: "free",
              likes_count: 3,
            },
          ];
    if (fixture.paged) {
      if (listStatus !== 200) return Response.json({ success: false }, { status: listStatus });
      const slice = secondPage
        ? [
            {
              ...post,
              id: "last",
              title: "Final portrait",
              visibility: "ppv",
              price_cents: 700,
              review_status: "approved",
            },
          ]
        : Array.from({ length: 24 }, (_, i) => ({
            ...post,
            id: "row-" + i,
            title: "Page one " + i,
            visibility: "free",
            review_status: "pending",
          }));
      return Response.json({ success: true, posts: slice, nextCursor: secondPage ? null : cursor });
    }
    return Response.json(
      malformed
        ? { success: true }
        : {
            success: true,
            nextCursor: null,
            posts: empty ? [] : posts.filter((post) => !deleted.has(post.id)),
          },
      { status: listStatus }
    );
  };
}

const attachment = {
  uploadId: creatorId,
  url: "/api/media/uploads/" + creatorId,
  type: "image",
  fileName: "photo.jpg",
  fileSize: 128,
  mimeType: "image/jpeg",
};
export async function uploadFiles() {
  if (["media", "missing"].includes(window.libraryFixture.draftMode ?? "")) return [attachment];
  throw Error("Unexpected media upload");
}
export function MultiMediaUpload(props: MultiMediaUploadProps) {
  if (window.libraryConfig?.realUpload) return <RealUpload {...props} />;
  const onUploadComplete = props.onUploadComplete as (files: unknown[]) => void;
  return (
    <button
      type="button"
      onClick={() => onUploadComplete([{ uploadId: creatorId, type: "image" }])}
    >
      Add fixture media
    </button>
  );
}
export async function deleteFile() {
  throw new Error("Unexpected delete");
}
