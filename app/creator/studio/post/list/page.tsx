"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { PageShell } from "@/components/page-shell";
import { StudioShell } from "@/components/shells/studio-shell";
import { MediaAsset } from "@/components/media-display";
import { useAuth } from "@/contexts/auth-context";
import { reviewLabels, reviewStatus } from "@/lib/post-review";
import { LIBRARY_PAGE_SIZE, loadLibrary } from "@/lib/creator-library";
import { ArchiveDialog, type ArchiveTarget, type ArchiveFields } from "./archive-dialog";
import { UUID_RE } from "@/lib/media-contract";
import type { Post as BasePost } from "@/lib/types";
import { Edit, Trash2, Eye, Plus, Search, List, Grid3X3, FileText, Download } from "@/lib/icons";
import { formatUsd } from "@/lib/format";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { PrivateDraft } from "./private-draft";
import "./creator-library-v6.css";

type Post = BasePost & Partial<ArchiveFields>;

const FILTERS = [
  ["all", "All"],
  ["free", "Free"],
  ["subscribers", "Subscribers"],
  ["ppv", "Pay per view"],
  ["archived", "Archived"],
] as const;
function priceLabel(post: Post) {
  if (post.visibility === "free") return "Free";
  if (post.visibility === "subscribers") return "Subscribers only";
  if (post.visibility !== "ppv") return "Access unavailable";
  return typeof post.price_cents === "number" &&
    Number.isSafeInteger(post.price_cents) &&
    post.price_cents >= 0
    ? formatUsd(post.price_cents)
    : "Price unavailable";
}
function likesLabel(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? String(value) : "—";
}
function dateLabel(value?: string) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime())
    ? date.toLocaleDateString("en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      })
    : "Date unavailable";
}

export default function CreatorPostListPage() {
  const router = useRouter();
  const auth = useAuth();
  const viewerId = auth.user?.id;
  const creatorAllowed = auth.authenticated && !!viewerId && auth.profile?.role === "creator";
  const [isLoading, setIsLoading] = useState(true);
  const [posts, setPosts] = useState<Post[]>([]);
  const [dataOwner, setDataOwner] = useState<string | undefined>(undefined);
  const [currentUser, setCurrentUser] = useState<{
    username: string;
    role: "fan" | "creator";
    avatar?: string;
  } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [filterStatus, setFilterStatus] = useState<string>("all");
  const [review, setReview] = useState("all");
  type LoadBatch = (all: boolean) => Promise<Post[] | null>;
  const [pager, setPager] = useState<{ load: LoadBatch } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [focusPost, setFocusPost] = useState<string | null>(null);
  const revealedPost = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!focusPost) return;
    revealedPost.current?.focus();
    setFocusPost(null);
  }, [focusPost]);
  const [visible, setVisible] = useState(LIBRARY_PAGE_SIZE);
  const [searchQuery, setSearchQuery] = useState("");
  const [archiveTarget, setArchiveTarget] = useState<ArchiveTarget | null>(null);
  const [archiveNotice, setArchiveNotice] = useState("");
  const [selectedPostId, setSelectedPostId] = useState<string | null>(null);
  const [deleteOpener, setDeleteOpener] = useState<HTMLButtonElement | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deleteAlert = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (deleteError && !isDeleting) deleteAlert.current?.focus();
  }, [deleteError, isDeleting]);
  // Stable lifetime token for asynchronous work; never used to render the UI.
  const [requests] = useState({ generation: 0, deleteController: null as AbortController | null });

  useEffect(() => {
    const controller = new AbortController();
    const generation = ++requests.generation;
    setPosts([]);
    setLoadingMore(false);
    setPager(null);
    setVisible(LIBRARY_PAGE_SIZE);
    setDataOwner(viewerId);
    setLoadError(null);
    setIsLoading(true);
    setArchiveTarget(null);
    setArchiveNotice("");
    setSelectedPostId(null);
    setIsDeleting(false);
    setDeleteError(null);
    if (!auth.authenticated || !viewerId) {
      router.push("/auth");
      setIsLoading(false);
    } else if (auth.profile?.role !== "creator") {
      router.push("/home");
      setIsLoading(false);
    } else {
      setCurrentUser({
        username: auth.profile.display_name || "Creator",
        role: "creator",
        avatar: auth.profile.avatar_url || undefined,
      });
      const pages = loadLibrary(viewerId, controller.signal);
      const stale = () => controller.signal.aborted || generation !== requests.generation;
      let busy = false;
      const load: LoadBatch = async (all) => {
        if (stale() || busy) return null;
        busy = true;
        setLoadingMore(true);
        try {
          const added: Post[] = [];
          let more = false;
          do {
            const batch = await pages.next();
            if (stale() || batch.done) return null;
            added.push(...batch.value.posts);
            more = batch.value.more;
          } while (more && all);
          setPosts((previous) => previous.concat(added));
          setPager(more ? { load } : null);
          return added;
        } catch {
          if (!stale()) {
            setPager(null);
            setPosts([]);
            setLoadError("Content library temporarily unavailable. Please try again.");
          }
          return null;
        } finally {
          busy = false;
          if (!stale()) {
            setLoadingMore(false);
            setIsLoading(false);
          }
        }
      };
      void load(false);
    }
    return () => {
      controller.abort();
      requests.generation++;
      requests.deleteController?.abort();
      requests.deleteController = null;
    };
  }, [
    router,
    auth.authenticated,
    viewerId,
    auth.profile?.role,
    auth.profile?.display_name,
    auth.profile?.avatar_url,
    loadAttempt,
    requests,
  ]);

  const loadingLibrary = isLoading || dataOwner !== viewerId;
  const filtering = !!searchQuery.trim() || filterStatus !== "all" || review !== "all";
  useEffect(() => {
    if (filtering && pager && !loadingMore && !loadingLibrary && creatorAllowed)
      void pager.load(true);
  }, [filtering, pager, loadingMore, loadingLibrary, creatorAllowed]);
  const matches = (post: Post) => {
    const query = searchQuery.trim().toLowerCase();
    return (
      (!query ||
        post.title?.toLowerCase().includes(query) ||
        post.content?.toLowerCase().includes(query)) &&
      (filterStatus === "all" ||
        (filterStatus === "archived"
          ? post.archived_at != null
          : post.visibility === filterStatus)) &&
      (review === "all" || reviewStatus(post.review_status) === review)
    );
  };
  const filteredPosts = posts.filter(matches);
  const handleDelete = async () => {
    if (!selectedPostId || isDeleting || requests.deleteController) return;
    const postId = selectedPostId;
    const generation = requests.generation;
    const controller = new AbortController();
    requests.deleteController = controller;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      const response = await fetch(`/api/posts/${encodeURIComponent(postId)}/delete`, {
        method: "DELETE",
        signal: controller.signal,
      });
      const result = await response.json();
      if (controller.signal.aborted || generation !== requests.generation) return;
      if (!response.ok || result?.success !== true) throw new Error("Delete failed");
      setSelectedPostId(null);
      setPosts((previous) => previous.filter((post) => post.id !== postId));
    } catch {
      if (!controller.signal.aborted && generation === requests.generation)
        setDeleteError("Delete failed. Please try again. Your post is still in the library.");
    } finally {
      if (requests.deleteController === controller) requests.deleteController = null;
      if (!controller.signal.aborted && generation === requests.generation) setIsDeleting(false);
    }
  };
  const handleExportCsv = async () => {
    const generation = requests.generation;
    const extra = pager ? await pager.load(true) : [];
    if (!extra || generation !== requests.generation) return;
    const exportRows = filteredPosts.concat(extra.filter(matches));
    if (!exportRows.length) return;
    const csvCell = (value: string) => {
      const safe = /^[\s]*[=+\-@]|^[\t\r]/.test(value) ? `'${value}` : value;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const rows = [
      ["Title", "Access", "Price (USD)", "Likes", "Created (UTC)", "Review status"],
      ...exportRows.map((post) => [
        post.title || post.content?.slice(0, 50) || "Untitled post",
        post.visibility || "Unknown",
        post.visibility === "ppv" ? priceLabel(post) : "",
        likesLabel(post.likes_count),
        dateLabel(post.created_at),
        reviewLabels[reviewStatus(post.review_status) ?? "unavailable"],
      ]),
    ];
    const blob = new Blob([rows.map((row) => row.map(csvCell).join(",")).join("\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `posts-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <PageShell
      theme="neutral"
      className="creator-library-v6"
      mainClassName="cl-main"
      user={currentUser}
      notificationCount={0}
      maxWidth="6xl"
    >
      {!creatorAllowed ? (
        <p role="status" className="cl-empty">
          Opening your workspace…
        </p>
      ) : (
        <StudioShell>
          <div className="cl-workspace">
            <header className="cl-header">
              <div>
                <p className="cl-eyebrow">Creator studio</p>
                <h1 id="library-heading" tabIndex={-1}>
                  Content Library
                </h1>
                <p>Manage your posts and media.</p>
              </div>
              <div className="cl-header-actions">
                <Button
                  variant="outline"
                  onClick={handleExportCsv}
                  disabled={
                    loadingLibrary ||
                    loadingMore ||
                    !!loadError ||
                    isDeleting ||
                    !filteredPosts.length
                  }
                >
                  <Download size={17} />
                  Export
                </Button>
                <Button asChild>
                  <Link href="/creator/new-post">
                    <Plus size={18} />
                    Create Post
                  </Link>
                </Button>
              </div>
            </header>
            <PrivateDraft key={viewerId} ownerId={viewerId} />
            <div className="cl-controls">
              <label className="cl-search">
                <span className="sr-only">Search your content</span>
                <Search size={18} aria-hidden="true" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(event) => {
                    setSearchQuery(event.target.value);
                    setVisible(LIBRARY_PAGE_SIZE);
                  }}
                  placeholder="Search your content"
                  disabled={loadingLibrary || !!loadError}
                />
              </label>
              <div className="cl-view" role="group" aria-label="Content layout">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Grid view"
                  aria-pressed={viewMode === "grid"}
                  onClick={() => setViewMode("grid")}
                >
                  <Grid3X3 size={18} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="List view"
                  aria-pressed={viewMode === "list"}
                  onClick={() => setViewMode("list")}
                >
                  <List size={18} />
                </Button>
              </div>
            </div>
            <div className="cl-filters" role="group" aria-label="Post access filter">
              {FILTERS.map(([value, label]) => (
                <button
                  key={value}
                  aria-pressed={filterStatus === value}
                  onClick={() => {
                    setFilterStatus(value);
                    setVisible(LIBRARY_PAGE_SIZE);
                  }}
                  disabled={loadingLibrary || !!loadError}
                >
                  {label}
                  {value === "all" && (
                    <span>
                      {loadingLibrary || loadError ? "—" : posts.length + (pager ? "+" : "")}
                    </span>
                  )}
                </button>
              ))}
            </div>
            <label className="cl-review">
              Review status
              <select
                disabled={loadingLibrary || !!loadError}
                value={review}
                onChange={(e) => {
                  setReview(e.target.value);
                  setVisible(LIBRARY_PAGE_SIZE);
                }}
              >
                <option value="all">Any status</option>
                {(["pending", "approved", "rejected"] as const).map((status) => (
                  <option key={status} value={status}>
                    {reviewLabels[status]}
                  </option>
                ))}
              </select>
            </label>
            {loadingLibrary ? (
              <div className="cl-loading" role="status" aria-live="polite">
                <p>Loading content library…</p>
                <div className="cl-skeletons" aria-hidden="true">
                  {[1, 2, 3, 4].map((id) => (
                    <div key={id} />
                  ))}
                </div>
              </div>
            ) : loadError ? (
              <div
                className="cl-empty"
                role="alert"
                aria-label="Content library temporarily unavailable"
              >
                <h2>Content library temporarily unavailable</h2>
                <p>{loadError}</p>
                <Button
                  variant="outline"
                  className="min-h-11"
                  disabled={loadingLibrary}
                  onClick={() => {
                    setIsLoading(true);
                    setLoadAttempt((attempt) => attempt + 1);
                  }}
                >
                  Try again
                </Button>
              </div>
            ) : (
              <>
                {archiveNotice && (
                  <p role="status" className="cl-result">
                    {archiveNotice}
                  </p>
                )}
                <p className="cl-result" role="status">
                  {filteredPosts.length} {filteredPosts.length === 1 ? "post" : "posts"}
                  {searchQuery.trim() || filterStatus !== "all" || review !== "all"
                    ? " matching your filters"
                    : " in your library"}
                  {loadingMore ? " · Loading more posts…" : pager ? " · More available" : null}
                </p>
                <div className={`cl-items cl-${viewMode}`} data-testid="creator-post-list">
                  {filteredPosts.slice(0, visible).map((post) => (
                    <article
                      key={post.id}
                      className="cl-item"
                      tabIndex={-1}
                      ref={focusPost === post.id ? revealedPost : undefined}
                      aria-label={post.title || "Post"}
                      data-testid="creator-post-list-item"
                      data-post-id={post.id}
                    >
                      <div className="cl-thumbnail">
                        {post.media?.[0]?.media_url ? (
                          <MediaAsset
                            src={post.media[0].media_url}
                            type={post.media[0].media_type}
                            alt={post.title || "Post media"}
                            interactive={false}
                            className="cl-media"
                          />
                        ) : (
                          <div className="cl-no-media">
                            <FileText size={28} aria-hidden="true" />
                            <span>No media preview</span>
                          </div>
                        )}
                      </div>
                      <div className="cl-item-body">
                        <div className="cl-post-heading">
                          <h2>{post.title || post.content?.slice(0, 50) || "Untitled post"}</h2>
                          <span className="cl-price">{priceLabel(post)}</span>
                        </div>
                        <p className="cl-date">
                          {reviewLabels[reviewStatus(post.review_status) ?? "unavailable"]}
                        </p>
                        {post.archived_at != null && (
                          <p className="cl-archived">Archived · {dateLabel(post.archived_at)}</p>
                        )}
                        <p className="cl-date">Created {dateLabel(post.created_at)}</p>
                        <p className="cl-likes">
                          <strong>{likesLabel(post.likes_count)}</strong> likes
                        </p>
                        <div className="cl-item-actions">
                          {post.archived_at == null && (
                            <Button asChild variant="outline">
                              <Link
                                href={`/creator/studio/post/edit/${encodeURIComponent(post.id)}`}
                                aria-label={`Edit ${post.title || "post"}`}
                              >
                                <Edit size={16} />
                                Edit
                              </Link>
                            </Button>
                          )}
                          <Button asChild variant="ghost">
                            <Link
                              href={`/posts/${encodeURIComponent(post.id)}`}
                              aria-label={`View ${post.title || "post"}`}
                            >
                              <Eye size={16} />
                              View
                            </Link>
                          </Button>
                          {post.review_status === "approved" &&
                            (post.visibility === "free" || post.visibility === "ppv") &&
                            post.archive_version &&
                            UUID_RE.test(post.archive_version) && (
                              <Button
                                variant="outline"
                                aria-label={`${post.archived_at != null ? "Restore" : "Archive"} ${post.title || "post"}`}
                                onClick={(event) => {
                                  if (!post.archive_version) return;
                                  setArchiveNotice("");
                                  setArchiveTarget({
                                    id: post.id,
                                    title:
                                      post.title || post.content?.slice(0, 50) || "Untitled post",
                                    version: post.archive_version,
                                    restore: post.archived_at != null,
                                    paid: post.visibility === "ppv",
                                    opener: event.currentTarget,
                                  });
                                }}
                              >
                                {post.archived_at != null ? "Restore" : "Archive"}
                              </Button>
                            )}
                          {post.archived_at == null && (
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Delete ${post.title || "post"}`}
                              onClick={(event) => {
                                setSelectedPostId(post.id);
                                setDeleteOpener(event.currentTarget);
                                setDeleteError(null);
                              }}
                            >
                              <Trash2 size={17} />
                            </Button>
                          )}
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
                {(filteredPosts.length > visible || pager) && (
                  <Button
                    variant="outline"
                    className="mt-4 w-full"
                    disabled={loadingMore}
                    onClick={async (event) => {
                      const trigger = event.currentTarget;
                      const keyboard = event.detail === 0;
                      const firstHidden = filteredPosts[visible];
                      const added = !firstHidden && pager ? await pager.load(false) : [];
                      if (!added) return;
                      const firstNew = firstHidden ?? added.find(matches);
                      if (
                        keyboard &&
                        firstNew &&
                        (document.activeElement === trigger ||
                          document.activeElement === document.body)
                      )
                        setFocusPost(firstNew.id);
                      setVisible((n) => n + LIBRARY_PAGE_SIZE);
                    }}
                  >
                    Show more posts
                  </Button>
                )}
                {!pager && !loadingMore && filteredPosts.length === 0 && (
                  <div className="cl-empty">
                    <FileText size={32} aria-hidden="true" />
                    <h2>No content found</h2>
                    <p>
                      {posts.length
                        ? "Try another search, access or review filter."
                        : "Create your first post to get started"}
                    </p>
                    {posts.length ? (
                      <Button
                        variant="outline"
                        onClick={() => {
                          setSearchQuery("");
                          setFilterStatus("all");
                          setReview("all");
                          setVisible(LIBRARY_PAGE_SIZE);
                        }}
                      >
                        Clear filters
                      </Button>
                    ) : (
                      <Button asChild>
                        <Link href="/creator/new-post">
                          <Plus size={18} />
                          Create Post
                        </Link>
                      </Button>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
          {archiveTarget && dataOwner === viewerId && !loadError && (
            <ArchiveDialog
              key={viewerId}
              owner={viewerId}
              target={archiveTarget}
              close={() => setArchiveTarget(null)}
              commit={(fields) => {
                setPosts((rows) =>
                  rows.map((row) =>
                    row.id === archiveTarget.id && row.archive_version === archiveTarget.version
                      ? { ...row, ...fields }
                      : row
                  )
                );
                setArchiveNotice(archiveTarget.restore ? "Post restored." : "Post archived.");
                setArchiveTarget(null);
              }}
              reload={() => {
                setArchiveTarget(null);
                setLoadAttempt((n) => n + 1);
              }}
            />
          )}
          <AlertDialog
            open={selectedPostId !== null}
            onOpenChange={(open) => {
              if (!open && !isDeleting) setSelectedPostId(null);
            }}
          >
            <AlertDialogContent
              className="gfs-v6 gfs-neutral cl-delete-dialog"
              onEscapeKeyDown={(event) => {
                if (isDeleting) event.preventDefault();
              }}
              onCloseAutoFocus={(event) => {
                const target = deleteOpener?.isConnected
                  ? deleteOpener
                  : document.getElementById("library-heading");
                if (target) {
                  target.focus();
                  if (document.activeElement === target) event.preventDefault();
                }
              }}
            >
              <AlertDialogHeader>
                <AlertDialogTitle>Delete Post</AlertDialogTitle>
                <AlertDialogDescription>
                  Delete this post from your library? This cannot be undone. Purchase records will
                  be preserved.
                </AlertDialogDescription>
              </AlertDialogHeader>
              {deleteError && (
                <p role="alert" tabIndex={-1} ref={deleteAlert} className="cl-delete-error">
                  {deleteError}
                </p>
              )}
              <AlertDialogFooter>
                <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  data-slot="button"
                  disabled={isDeleting}
                  onClick={(event) => {
                    event.preventDefault();
                    void handleDelete();
                  }}
                >
                  {isDeleting ? "Deleting…" : "Delete"}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </StudioShell>
      )}
    </PageShell>
  );
}
