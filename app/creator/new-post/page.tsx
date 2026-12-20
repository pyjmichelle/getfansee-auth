"use client";

import "./editor.css";

import { useState, useEffect, useLayoutEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { PageShell } from "@/components/page-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { type PostVisibility } from "@/lib/types";
import { useAuth } from "@/contexts/auth-context";
import { toast } from "sonner";
import { MultiMediaUpload } from "@/components/multi-media-upload";
import { TagSelector } from "@/components/tag-selector";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  MAX_MEDIA_FILES,
  type MediaFile,
  validateFile,
  UUID_RE,
  pendingMediaUrl,
} from "@/lib/media-contract";
import { deleteFile } from "@/lib/storage";
import { Analytics } from "@/lib/analytics";
import {
  ArrowLeft,
  Edit3,
  Image,
  Hash,
  Eye,
  Users,
  Lock,
  Globe,
  Info,
  Calendar,
  Send,
  Loader2,
} from "@/lib/icons";
import Link from "next/link";
import { draftSnapshot, usePrivateDraft, useUnsavedPostGuard } from "./use-private-draft";
import { submissionAttempt } from "./submission";
import { createPostRequest } from "./create-post-request";

export default function NewPostPage() {
  const { authenticated, user, profile } = useAuth();
  return <PostEditor key={authenticated ? user?.id + "/" + profile?.role : "guest"} />;
}

function PostEditor() {
  const lifetime = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);
  const router = useRouter();
  const auth = useAuth();
  const [isLoading, setIsLoading] = useState(true);
  const [prepareSubmission] = useState(submissionAttempt);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<{
    username: string;
    role: "fan" | "creator";
    avatar?: string;
  } | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);

  const [formData, setFormData] = useState({
    title: "",
    content: "",
    visibility: "free" as PostVisibility,
    price: "",
    preview_enabled: false,
    watermark_enabled: true, // 默认开启
  });
  const [mediaFiles, setMediaFiles] = useState<MediaFile[]>([]);
  const [isMediaUploading, setIsMediaUploading] = useState(false);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);

  const draft = usePrivateDraft(
    auth.authenticated && auth.profile?.role === "creator" ? (auth.user?.id ?? null) : null,
    setFormData,
    setSelectedTags,
    setMediaFiles
  );
  const completeMedia = mediaFiles.every(
    (file) =>
      UUID_RE.test(file.uploadId) &&
      file.url === pendingMediaUrl(file.uploadId) &&
      file.fileName?.trim() &&
      validateFile({ type: file.mimeType, size: file.fileSize }).valid &&
      file.type === (file.mimeType.startsWith("image/") ? "image" : "video")
  );
  const currentSnapshot = draftSnapshot(formData, selectedTags, mediaFiles);
  const saved = draft.snapshot === currentSnapshot;
  const initialSnapshot = useRef(currentSnapshot);
  const beforeNavigate = useUnsavedPostGuard(
    isMediaUploading || (draft.snapshot || initialSnapshot.current) !== currentSnapshot
  );
  const busy = isSaving || isMediaUploading || draft.saving;

  useEffect(() => {
    const checkAuth = async () => {
      try {
        if (!auth.authenticated || !auth.user) {
          router.push("/auth");
          return;
        }

        setCurrentUserId(auth.user.id);

        const profile = auth.profile;
        if (!profile) {
          setError("Unable to load profile");
          return;
        }

        setCurrentUser({
          username: profile.display_name || "user",
          role: (profile.role || "fan") as "fan" | "creator",
          avatar: profile.avatar_url || undefined,
        });

        // 检查是否为 creator
        if (profile.role !== "creator") {
          setError("Only creators can post");
        }
      } catch (err) {
        console.error("[new-post] checkAuth error", err);
        setError("Failed to load, please try again");
      } finally {
        setIsLoading(false);
      }
    };

    checkAuth();
  }, [router, auth.authenticated, auth.user, auth.profile]);

  const validPrice =
    /^\d+(\.\d{1,2})?$/.test(formData.price) &&
    Number(formData.price) >= 1 &&
    Number(formData.price) <= 21474836.47;
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (busy) return;

    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted) return;
    if (!currentUserId) {
      setError("User not logged in");
      return;
    }

    if (!formData.content.trim()) {
      setError("Content is required");
      return;
    }

    // 验证 PPV 价格
    if (formData.visibility === "ppv") {
      if (!validPrice) {
        setError("Enter $1.00 to $21,474,836.47 with up to two decimals.");
        return;
      }
    }

    let saved = false;
    try {
      setIsSaving(true);
      setError(null);

      const payload = createPostRequest(formData, mediaFiles);

      const body = JSON.stringify(payload);
      const attempt = await prepareSubmission(currentUserId, body);
      if (signal.aborted) return;
      const response = await fetch("/api/posts", {
        signal,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": attempt.key,
          "X-Expected-User-Id": currentUserId,
        },
        body,
      });

      const result = await response.json();
      if (signal.aborted) return;

      if (
        response.ok &&
        result.success === true &&
        typeof result.postId === "string" &&
        result.postId
      ) {
        saved = true;
        attempt.finish();
        Analytics.postCreated(formData.visibility, mediaFiles.length > 0);
        // 如果有标签，保存标签
        if (selectedTags.length > 0) {
          try {
            const tags = await fetch(`/api/posts/${encodeURIComponent(result.postId)}/tags`, {
              signal,
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ tagIds: selectedTags }),
            });
            if (!tags.ok || (await tags.json()).success !== true)
              throw new Error("Tags unavailable");
          } catch {
            if (signal.aborted) return;
            toast.error("Post saved, but tags could not be confirmed.");
          }
        }
        if (signal.aborted) return;
        router.replace(
          "/creator/studio/post/success?" + new URLSearchParams({ postId: result.postId })
        );
      } else {
        const errMsg = result.error || "Failed to create, please try again";
        setError(errMsg);
        toast.error(errMsg);
      }
    } catch (err) {
      if (signal.aborted) return;
      console.error("[new-post] handleSubmit error", err);
      const errMsg = "Could not confirm submission. Check your content library before retrying.";
      setError(errMsg);
      toast.error(errMsg);
    } finally {
      if (!signal.aborted && !saved) setIsSaving(false);
    }
  };

  // Show minimal loading state during auth check
  if (isLoading || draft.loading) {
    return (
      <PageShell
        theme="neutral"
        user={currentUser}
        notificationCount={0}
        maxWidth="5xl"
        hideBottomNav
      >
        <div className="pb-24 space-y-6 animate-pulse">
          <div className="h-10 w-64 bg-surface-raised rounded" />
          <div className="grid md:grid-cols-3 gap-6">
            <div className="pe-stack">
              <div className="h-64 bg-surface-raised rounded-2xl" />
              <div className="h-48 bg-surface-raised rounded-2xl" />
            </div>
            <div className="h-96 bg-surface-raised rounded-2xl" />
          </div>
        </div>
      </PageShell>
    );
  }

  if (error && currentUser?.role !== "creator") {
    return (
      <PageShell
        theme="neutral"
        user={currentUser}
        notificationCount={0}
        maxWidth="5xl"
        hideBottomNav
      >
        <div className="pb-24">
          <div className="bg-surface-raised border border-border-base rounded-2xl p-8 text-center">
            <div className="w-16 h-16 bg-[var(--wine)]/10 rounded-2xl flex items-center justify-center mx-auto mb-4">
              <Lock size={32} className="text-wine-text" />
            </div>
            <h1 className="text-2xl font-bold text-text-primary mb-2">Creator access</h1>
            <p className="text-text-tertiary mb-6">
              Only Creators can post. New Creator approvals are currently unavailable.
            </p>
            <Button
              onClick={() => router.push("/home")}
              className="px-6 py-3 bg-[var(--wine)] text-white rounded-xl font-semibold hover:bg-[var(--wine)]/90 transition-all :scale-95 focus-visible:ring-2 focus-visible:ring-[var(--wine)]"
            >
              Back to Home
            </Button>
          </div>
        </div>
      </PageShell>
    );
  }

  if (draft.unavailable) {
    return (
      <PageShell
        theme="neutral"
        user={currentUser}
        notificationCount={0}
        maxWidth="5xl"
        hideBottomNav
      >
        <p role="alert">This draft could not be opened. It may have changed or been deleted.</p>
        <Link href="/creator/studio/post/list" className="underline">
          Return to content library
        </Link>
      </PageShell>
    );
  }

  const visibilityOptions = [
    {
      value: "free" as const,
      icon: Globe,
      label: "Free",
      description: "Everyone can see this post",
      color: "text-success",
    },
    {
      value: "subscribers" as const,
      icon: Users,
      label: "Subscribers Only",
      description: "Only your subscribers can view",
      color: "text-wine-text",
    },
    {
      value: "ppv" as const,
      icon: Lock,
      label: "Pay Per View",
      description: "One-time unlock for specific price",
      color: "text-brand-accent",
    },
  ];

  const canPublish =
    formData.content.trim().length > 0 &&
    !isMediaUploading &&
    (formData.visibility !== "ppv" || validPrice);
  const publishLabel = isSaving
    ? "Submitting…"
    : formData.visibility === "ppv" && validPrice
      ? "Publish · $" + Number(formData.price).toFixed(2)
      : "Publish";
  const handleDiscardAndExit = async () => {
    if (busy) return;
    setIsSaving(true);
    const pending = mediaFiles.filter((file) => !draft.protectedIds.includes(file.uploadId));
    const cancellations = await Promise.allSettled(
      pending.map((file) => deleteFile(file.uploadId))
    );
    if (lifetime.current?.signal.aborted) return;
    const cancelled = new Set(
      pending
        .filter((_, index) => {
          const result = cancellations[index];
          return result.status === "fulfilled" && result.value;
        })
        .map((file) => file.uploadId)
    );
    if (cancelled.size !== pending.length) {
      setMediaFiles(mediaFiles.filter((file) => !cancelled.has(file.uploadId)));
      setError("Some pending uploads could not be cancelled. Retry discarding your draft.");
      setIsSaving(false);
      return;
    }
    router.push("/creator/studio");
  };

  return (
    <PageShell
      theme="neutral"
      user={currentUser}
      notificationCount={0}
      maxWidth="5xl"
      hideBottomNav
      beforeNavigate={beforeNavigate}
    >
      <div data-testid="page-ready" className="post-editor">
        <header className="pe-heading">
          <Link href="/creator/studio" aria-label="Back to Studio">
            <ArrowLeft size={20} />
          </Link>
          <h1>New post</h1>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                className="px-5 py-2.5 bg-surface-raised border border-border-base rounded-xl font-semibold hover:bg-surface-overlay transition-all flex items-center gap-2 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-[var(--wine)]"
              >
                Discard & Exit
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent className="gfs-v6 gfs-neutral pe-discard">
              <AlertDialogHeader>
                <AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle>
                <AlertDialogDescription>
                  Unsaved edits and pending uploads will be discarded. Any saved draft stays in your
                  library.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep editing</AlertDialogCancel>
                <AlertDialogAction onClick={handleDiscardAndExit}>Discard & Exit</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </header>
        {/* Error Message */}
        {error && (
          <div
            role="alert"
            className="mb-6 p-4 bg-error/10 border border-error/20 rounded-xl flex items-center gap-3"
          >
            <Info size={20} className="text-error flex-shrink-0" />
            <p className="text-small text-error">{error}</p>
          </div>
        )}

        {/* Main Content */}
        {/* Only an explicit activation of Publish may submit for review. */}
        <form onSubmit={(event) => event.preventDefault()}>
          <div className="pe-grid">
            {/* Left Column - Content */}
            <div className="pe-stack">
              {/* Media Upload */}
              <div className="pe-block" data-testid="upload-zone">
                <label className="font-semibold flex items-center gap-2 mb-4">
                  <Image size={18} className="text-wine-text" />
                  Media
                </label>
                <MultiMediaUpload
                  ownerId={currentUserId ?? ""}
                  files={mediaFiles}
                  protectedUploadIds={draft.protectedIds}
                  onUploadComplete={(files) => {
                    draft.clearMediaWarning();
                    setMediaFiles(files);
                    setError(null);
                  }}
                  onUploadError={(uploadError) => {
                    if (lifetime.current?.signal.aborted) return;
                    setError(uploadError);
                    toast.error(uploadError);
                  }}
                  onUploadStateChange={setIsMediaUploading}
                  maxFiles={MAX_MEDIA_FILES}
                  disabled={isSaving || draft.saving}
                />
                {draft.snapshot &&
                  !saved &&
                  draft.protectedIds.some(
                    (id) => !mediaFiles.some((file) => file.uploadId === id)
                  ) && (
                    <p className="text-small text-text-tertiary mt-3">
                      Save to remove attachments from the draft. You can still use the removed
                      uploads in an open editor for up to 24 hours.
                    </p>
                  )}
                {mediaFiles.length > 0 && (
                  <p className="text-small text-text-tertiary mt-3">
                    {mediaFiles.length} file(s) uploaded
                  </p>
                )}
              </div>

              {/* Post Title */}
              <div className="pe-block">
                <label htmlFor="title" className="font-semibold flex items-center gap-2 mb-4">
                  <Edit3 size={18} className="text-wine-text" />
                  Title (optional)
                </label>
                <Input
                  id="title"
                  value={formData.title}
                  onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                  placeholder="Give your post a title..."
                  maxLength={200}
                  disabled={busy}
                  className="w-full px-4 py-3 bg-surface-base border border-border-subtle rounded-xl focus:outline-none focus:ring-2 focus:ring-[var(--wine)]/30 focus:border-[var(--border-wine)] transition-all text-text-primary placeholder:text-text-quaternary"
                  data-testid="post-title"
                />
              </div>

              {/* Content Textarea */}
              <div className="pe-block">
                <div className="flex items-center justify-between mb-4">
                  <label htmlFor="content" className="font-semibold flex items-center gap-2">
                    <Edit3 size={18} className="text-wine-text" />
                    Caption
                  </label>
                  <span className="text-small text-text-tertiary">
                    {formData.content.length}/5000
                  </span>
                </div>
                <Textarea
                  id="content"
                  required
                  value={formData.content}
                  onChange={(e) => setFormData({ ...formData, content: e.target.value })}
                  placeholder="Write a caption…"
                  rows={4}
                  maxLength={5000}
                  disabled={busy}
                  className="w-full px-4 py-3 bg-surface-base border border-border-subtle rounded-xl focus:outline-none focus:ring-2 focus:ring-[var(--wine)]/30 focus:border-[var(--border-wine)] transition-all resize-none text-text-primary placeholder:text-text-quaternary"
                  data-testid="post-content"
                />
                <div className="flex items-center gap-4 mt-3 text-small text-text-tertiary">
                  <div className="flex items-center gap-1.5">
                    <span>Markdown supported</span>
                  </div>
                </div>
              </div>

              {/* Tags */}
              {!isLoading && currentUser?.role === "creator" && (
                <div className="pe-block">
                  <label className="font-semibold flex items-center gap-2 mb-4">
                    <Hash size={18} className="text-wine-text" />
                    Tags
                  </label>
                  <fieldset disabled={busy}>
                    <TagSelector
                      category="content"
                      selectedTags={selectedTags}
                      onChange={setSelectedTags}
                      maxTags={5}
                    />
                  </fieldset>
                  <p className="text-small text-text-tertiary flex items-center gap-2 mt-3">
                    <Info size={14} />
                    {selectedTags.length}/5 tags • Add tags to help users discover your content
                  </p>
                </div>
              )}
            </div>

            {/* Right Column - Settings */}
            <div className="pe-stack">
              {/* Visibility Settings */}
              <div className="pe-block" data-testid="visibility-toggle">
                <label className="font-semibold flex items-center gap-2 mb-4">
                  <Eye size={18} className="text-wine-text" />
                  Audience
                </label>

                <div className="pe-options" role="radiogroup" aria-label="Audience">
                  {visibilityOptions.map((option) => (
                    <label key={option.value} className="pe-option">
                      <div className="flex items-start gap-3">
                        <input
                          type="radio"
                          name="visibility"
                          value={option.value}
                          checked={formData.visibility === option.value}
                          onChange={() =>
                            setFormData({
                              ...formData,
                              visibility: option.value,
                              price: option.value === "ppv" ? formData.price : "",
                            })
                          }
                          disabled={busy}
                          className="mt-1"
                        />
                        <div className="flex-1">
                          <div className="flex items-center gap-2 mb-1">
                            <option.icon size={18} aria-hidden="true" />
                            <span className="font-semibold text-text-primary">{option.label}</span>
                          </div>
                          <p className="text-small text-text-tertiary">{option.description}</p>
                        </div>
                      </div>
                    </label>
                  ))}
                </div>

                {/* Alpha notice: fans can't pay in-app yet for paid visibility */}
                {(formData.visibility === "subscribers" || formData.visibility === "ppv") && (
                  <div
                    className="mt-4 p-3 rounded-xl bg-[var(--wine)]/8 border border-[var(--wine)]/20 flex items-start gap-2"
                    data-testid="new-post-alpha-notice"
                  >
                    <Info size={14} className="text-wine-text mt-0.5 shrink-0" />
                    <p className="text-tiny text-text-secondary leading-relaxed">
                      Fans can’t unlock paid posts in the app yet.
                    </p>
                  </div>
                )}

                {/* Price Input for PPV */}
                {formData.visibility === "ppv" && (
                  <div className="mt-4 pt-4 border-t border-border-subtle">
                    <label htmlFor="price" className="block mb-2 text-small font-semibold">
                      Unlock price (USD)
                    </label>
                    <div className="relative">
                      <span className="absolute left-4 top-1/2 -translate-y-1/2 text-text-tertiary font-semibold">
                        $
                      </span>
                      <Input
                        id="price"
                        inputMode="decimal"
                        max="21474836.47"
                        aria-describedby="price-info"
                        aria-invalid={Boolean(formData.price && !validPrice)}
                        type="number"
                        value={formData.price}
                        onChange={(e) => setFormData({ ...formData, price: e.target.value })}
                        placeholder="0.00"
                        min="1.00"
                        step="0.01"
                        disabled={busy}
                        className="w-full pl-9 pr-4 py-3 bg-surface-base border border-border-base rounded-xl focus:outline-none focus:ring-2 focus:ring-[var(--wine)]/30 focus:border-[var(--border-wine)] transition-all"
                        data-testid="price-input"
                      />
                    </div>
                    <p
                      id="price-info"
                      aria-live="polite"
                      className="text-tiny text-text-tertiary mt-2 flex items-center gap-1"
                    >
                      <Info size={12} />
                      {formData.price && !validPrice
                        ? "Enter $1.00 to $21,474,836.47 with up to two decimals."
                        : "Minimum $1.00. Use up to two decimals."}
                    </p>

                    {/* Price Suggestions */}
                    <div className="pe-prices">
                      {["2.99", "4.99", "9.99", "19.99"].map((suggested) => (
                        <button
                          key={suggested}
                          aria-pressed={validPrice && Number(formData.price) === Number(suggested)}
                          disabled={busy}
                          type="button"
                          onClick={() => setFormData({ ...formData, price: suggested })}
                          className="flex-1 px-3 py-2 bg-surface-base border border-border-base rounded-lg text-small font-semibold hover:bg-[var(--wine)]/10 hover:border-[var(--border-wine)]/30 transition-all"
                        >
                          ${suggested}
                        </button>
                      ))}
                    </div>

                    {validPrice && (
                      <div className="mt-4 p-3 bg-success/10 border border-success/20 rounded-xl">
                        <p className="text-small text-text-tertiary">
                          Net earnings depend on the applicable platform fee and adjustments.
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Preview/Watermark Options */}
              {(mediaFiles.some((f) => f.type === "video") ||
                mediaFiles.some((f) => f.type === "image")) && (
                <div className="pe-block">
                  <label className="font-semibold flex items-center gap-2 mb-4">
                    <Calendar size={18} className="text-wine-text" />
                    Media Options
                  </label>

                  {/* Preview Enabled (for videos) */}
                  {mediaFiles.some((f) => f.type === "video") && (
                    <div className="flex items-center justify-between p-3 bg-surface-base border border-border-base rounded-xl mb-3">
                      <div className="flex-1">
                        <Label htmlFor="preview_enabled" className="text-small font-semibold">
                          Enable Preview
                        </Label>
                        <p id="preview-unavailable" className="text-tiny text-text-tertiary">
                          Private media previews are unavailable in this version.
                        </p>
                      </div>
                      <Switch
                        id="preview_enabled"
                        checked={false}
                        disabled
                        aria-describedby="preview-unavailable"
                      />
                    </div>
                  )}

                  {/* Watermark Enabled (for images) */}
                  {mediaFiles.some((f) => f.type === "image") && (
                    <div className="flex items-center justify-between p-3 bg-surface-base border border-border-base rounded-xl">
                      <div className="flex-1">
                        <Label htmlFor="watermark_enabled" className="text-small font-semibold">
                          Enable Watermark
                        </Label>
                        <p className="text-tiny text-text-tertiary">
                          Visual watermark in the viewer
                        </p>
                      </div>
                      <Switch
                        id="watermark_enabled"
                        checked={formData.watermark_enabled}
                        onCheckedChange={(checked) =>
                          setFormData({ ...formData, watermark_enabled: checked })
                        }
                        disabled={busy}
                      />
                    </div>
                  )}
                </div>
              )}
              <section aria-label="Publishing" className="pe-block">
                <h2>Publishing</h2>
                <p className="pe-review">
                  Posts are reviewed before they become visible to your audience.
                </p>
                <section aria-label="Private draft" className="pe-draft">
                  <div className="min-w-0 flex-1 basis-56 text-sm">
                    <h2 className="font-semibold">Private draft</h2>
                    <p className="text-neutral-300">
                      Save a title or caption with media, tags and settings in your{" "}
                      <a
                        className="underline"
                        href="/creator/studio/post/list"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        library (new tab)
                      </a>
                      . Publishing moves used attachments to the post and keeps your saved text.
                    </p>
                    <p role="status" className="mt-1 font-medium">
                      {!completeMedia || isMediaUploading
                        ? "Drafts cannot store media until uploads are complete."
                        : draft.saving
                          ? "Saving…"
                          : draft.notice ||
                            (saved ? "Draft saved." : draft.snapshot ? "Unsaved changes" : "")}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="min-h-11 rounded-full bg-white px-5 text-sm font-semibold text-black disabled:opacity-50 focus-visible:outline-offset-4"
                    disabled={
                      busy ||
                      !currentUserId ||
                      saved ||
                      !completeMedia ||
                      !(formData.title.trim() || formData.content.trim())
                    }
                    onClick={() =>
                      void draft.save(formData, selectedTags, mediaFiles, lifetime.current?.signal)
                    }
                  >
                    Save draft
                  </button>
                </section>

                {["submit-button", "submit-button-mobile"].map((id) => (
                  <button
                    key={id}
                    type="button"
                    onClick={handleSubmit}
                    className="pe-publish"
                    data-testid={id}
                    disabled={!canPublish || busy}
                  >
                    {isSaving ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                    {publishLabel}
                  </button>
                ))}
              </section>
            </div>
          </div>
        </form>
      </div>
    </PageShell>
  );
}
