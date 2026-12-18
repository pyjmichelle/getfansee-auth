import { privateMediaJson } from "@/lib/media-response";
import { HttpError } from "@/lib/http-errors";
import { mediaError } from "@/lib/media-response";
import { CreatorEligibilityLookupError, listCreatorPosts } from "@/lib/posts";
import { libraryPage, readLibraryCursor } from "@/lib/creator-library";
import { getCurrentUser } from "@/lib/auth-server";

export async function GET(request?: Request) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return privateMediaJson({ error: "Unauthorized" }, { status: 401 });
    }

    const expected = request?.headers.get("X-Expected-User-Id");
    if (expected != null && expected !== user.id)
      return privateMediaJson({ success: false, error: "Account changed" }, { status: 409 });
    const query = request ? new URL(request.url).searchParams : new URLSearchParams();
    if (query.has("paged") || query.has("cursor")) {
      const raw = query.get("cursor");
      const cursor = raw === null ? null : readLibraryCursor(raw);
      if (
        query.get("paged") !== "1" ||
        query.getAll("paged").length !== 1 ||
        query.getAll("cursor").length > 1 ||
        (raw !== null && !cursor)
      )
        return privateMediaJson({ success: false, error: "Invalid page" }, { status: 400 });
      const rows = await listCreatorPosts(user.id, undefined, { cursor });
      return privateMediaJson({ success: true, ...libraryPage(rows) });
    }
    const posts = await listCreatorPosts(user.id);

    return privateMediaJson({ success: true, posts });
  } catch (err: unknown) {
    if (err instanceof HttpError) return mediaError(err);
    if (err instanceof CreatorEligibilityLookupError) {
      return privateMediaJson(
        { success: false, error: "Service temporarily unavailable" },
        { status: 503 }
      );
    }
    console.error("[api] creator posts error:", err);
    return privateMediaJson({ success: false, error: "Content unavailable" }, { status: 500 });
  }
}
