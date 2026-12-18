"use client";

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
import { MAX_MEDIA_FILES, type MediaFile } from "@/lib/media-contract";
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
import { usePrivateDraft, useUnsavedPostGuard } from "./use-private-draft";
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
    setSelectedTags
  );
  const saved = draft.snapshot === JSON.stringify([formData, selectedTags]);
  const initialSnapshot = useRef(JSON.stringify([formData, selectedTags]));
  const beforeNavigate = useUnsavedPostGuard(
    Boolean(
      mediaFiles.length ||
      isMediaUploading ||
      (draft.snapshot || initialSnapshot.current) !== JSON.stringify([formData, selectedTags])
    )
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
      const priceValue = parseFloat(formData.price);
      if (!formData.price.trim() || isNaN(priceValue) || priceValue < 1.0) {
        setError("PPV price must be at least $1.00");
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
      <PageShell user={currentUser} notificationCount={0} maxWidth="5xl" hideBottomNav>
        <div className="pb-24 space-y-6 animate-pulse">
          <div className="h-10 w-64 bg-surface-raised rounded" />
          <div className="grid md:grid-cols-3 gap-6">
            <div className="md:col-span-2 space-y-6">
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
      <PageShell user={currentUser} notificationCount={0} maxWidth="5xl" hideBottomNav>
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
      <PageShell user={currentUser} notificationCount={0} maxWidth="5xl" hideBottomNav>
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
    (formData.visibility !== "ppv" || (formData.price && parseFloat(formData.price) > 0));
  const handleDiscardAndExit = async () => {
    if (busy) return;
    setIsSaving(true);
    const cancellations = await Promise.allSettled(
      mediaFiles.map((file) => deleteFile(file.uploadId))
    );
    if (lifetime.current?.signal.aborted) return;
    const remaining = mediaFiles.filter((_, index) => {
      const result = cancellations[index];
      return result.status === "rejected" || !result.value;
    });
    setMediaFiles(remaining);
    if (remaining.length > 0) {
      setError("Some pending uploads could not be cancelled. Retry discarding your draft.");
      setIsSaving(false);
      return;
    }
    router.push("/creator/studio");
  };

  return (
    <PageShell
      user={currentUser}
      notificationCount={0}
      maxWidth="5xl"
      hideBottomNav
      beforeNavigate={beforeNavigate}
    >
      <div data-testid="page-ready" className="pb-24">
        {/* Header */}
        <div className="flex items-center justify-between mb-8">
          <div className="flex items-center gap-4">
            <Link
              href="/creator/studio"
              className="p-2.5 hover:bg-surface-raised rounded-xl transition-colors active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-[var(--wine)]"
              aria-label="Back to Studio"
            >
              <ArrowLeft size={24} />
            </Link>
            <div>
              <h1 className="text-3xl font-bold mb-1 text-text-primary">Create New Post</h1>
              <p className="text-text-tertiary text-small">Share your content with your audience</p>
            </div>
          </div>

          <div className="hidden md:flex items-center gap-3">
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
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Unsaved edits and pending uploads will be discarded. Any saved text draft stays
                    in your library.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Keep editing</AlertDialogCancel>
                  <AlertDialogAction onClick={handleDiscardAndExit}>
                    Discard & Exit
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
            <Button
              onClick={handleSubmit}
              disabled={!canPublish || busy}
              variant="gradient"
              className="px-6 py-2.5 text-white rounded-xl font-semibold hover:opacity-90 transition-all disabled:opacity-40 disabled:cursor-not-allowed 2 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-[var(--wine)]"
              data-testid="submit-button"
            >
              {isSaving ? (
                <>
                  <Loader2 size={18} className="animate-spin" />
                  Submitting...
                </>
              ) : (
                <>
                  <Send size={18} />
                  Publish
                </>
              )}
            </Button>
          </div>
        </div>

        <p className="mb-4 text-sm">
          Posts are reviewed before they become visible to your audience.
        </p>
        <section
          aria-label="Private text draft"
          className="mb-6 flex flex-wrap items-center gap-4 rounded-2xl border border-neutral-700 bg-neutral-900 p-4 text-white"
        >
          <div className="min-w-0 flex-1 basis-56 text-sm">
            <h2 className="font-semibold">Private text draft</h2>
            <p className="text-neutral-300">
              One draft saves text, tags and settings. It stays in your{" "}
              <a
                className="underline"
                href="/creator/studio/post/list"
                target="_blank"
                rel="noopener noreferrer"
              >
                library (new tab)
              </a>{" "}
              after publishing.
            </p>
            <p role="status" className="mt-1 font-medium">
              {mediaFiles.length || isMediaUploading
                ? "Drafts cannot store media. Remove attachments to save."
                : draft.saving
                  ? "Saving…"
                  : draft.notice ||
                    (saved ? "Text draft saved." : draft.snapshot ? "Unsaved changes" : "")}
            </p>
          </div>
          <button
            type="button"
            className="min-h-11 rounded-full bg-white px-5 text-sm font-semibold text-black disabled:opacity-50 focus-visible:outline-offset-4"
            disabled={
              busy ||
              !currentUserId ||
              saved ||
              mediaFiles.length > 0 ||
              !(formData.title.trim() || formData.content.trim())
            }
            onClick={() => void draft.save(formData, selectedTags, lifetime.current?.signal)}
          >
            Save text draft
          </button>
        </section>
        {/* Error Message */}
        {error && (
          <div className="mb-6 p-4 bg-error/10 border border-error/20 rounded-xl flex items-center gap-3">
            <Info size={20} className="text-error flex-shrink-0" />
            <p className="text-small text-error">{error}</p>
          </div>
        )}

        {/* Main Content */}
        <form onSubmit={handleSubmit}>
          <div className="grid md:grid-cols-3 gap-8">
            {/* Left Column - Content */}
            <div className="md:col-span-2 space-y-6">
              {/* Post Title */}
              <div className="card-block p-6">
                <label className="font-semibold flex items-center gap-2 mb-4">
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
              <div className="card-block p-6">
                <div className="flex items-center justify-between mb-4">
                  <label className="font-semibold flex items-center gap-2">
                    <Edit3 size={18} className="text-wine-text" />
                    Post Content
                  </label>
                  <span className="text-small text-text-tertiary">
                    {formData.content.length}/5000
                  </span>
                </div>
                <Textarea
                  id="content"
                  value={formData.content}
                  onChange={(e) => setFormData({ ...formData, content: e.target.value })}
                  placeholder="What do you want to share with your fans? Share your thoughts, updates, or exclusive content..."
                  rows={10}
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

              {/* Media Upload */}
              <div className="card-block p-6" data-testid="upload-zone">
                <label className="font-semibold flex items-center gap-2 mb-4">
                  <Image size={18} className="text-wine-text" />
                  Media Attachments
                </label>
                <MultiMediaUpload
                  ownerId={currentUserId ?? ""}
                  files={mediaFiles}
                  onUploadComplete={(files) => {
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
                {mediaFiles.length > 0 && (
                  <p className="text-small text-text-tertiary mt-3">
                    {mediaFiles.length} file(s) uploaded
                  </p>
                )}
              </div>

              {/* Tags */}
              {!isLoading && currentUser?.role === "creator" && (
                <div className="card-block p-6">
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
            <div className="space-y-6">
              {/* Visibility Settings */}
              <div className="card-block p-6 sticky top-24" data-testid="visibility-toggle">
                <label className="font-semibold flex items-center gap-2 mb-4">
                  <Eye size={18} className="text-wine-text" />
                  Post Visibility
                </label>

                <div className="space-y-3">
                  {visibilityOptions.map((option) => (
                    <label
                      key={option.value}
                      className={`block p-4 rounded-xl border-2 cursor-pointer transition-all ${
                        formData.visibility === option.value
                          ? "border-[var(--border-wine)] 10"
                          : "border-border-subtle hover:border-border-base bg-surface-base"
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <input
                          type="radio"
                          name="visibility"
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
                            <option.icon size={18} className={option.color} />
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
                      During the Alpha, fans can&apos;t unlock this in-app yet — they&apos;ll see
                      your external links instead. Pricing is saved now and will activate
                      automatically once in-app payments launch in Beta.
                    </p>
                  </div>
                )}

                {/* Price Input for PPV */}
                {formData.visibility === "ppv" && (
                  <div className="mt-4 pt-4 border-t border-border-subtle">
                    <label className="block mb-2 text-small font-semibold">Set Price</label>
                    <div className="relative">
                      <span className="absolute left-4 top-1/2 -translate-y-1/2 text-text-tertiary font-semibold">
                        $
                      </span>
                      <Input
                        id="price"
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
                    <p className="text-tiny text-text-tertiary mt-2 flex items-center gap-1">
                      <Info size={12} />
                      Minimum: $1.00 • Platform fee: 20%
                    </p>

                    {/* Price Suggestions */}
                    <div className="flex flex-wrap gap-2 mt-3">
                      {["2.99", "4.99", "9.99", "19.99"].map((suggested) => (
                        <button
                          key={suggested}
                          disabled={busy}
                          type="button"
                          onClick={() => setFormData({ ...formData, price: suggested })}
                          className="flex-1 px-3 py-2 bg-surface-base border border-border-base rounded-lg text-small font-semibold hover:bg-[var(--wine)]/10 hover:border-[var(--border-wine)]/30 transition-all"
                        >
                          ${suggested}
                        </button>
                      ))}
                    </div>

                    {formData.price && parseFloat(formData.price) >= 1.0 && (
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
                <div className="card-block p-6">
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
            </div>
          </div>
        </form>

        {/* Mobile Action Buttons */}
        <div className="md:hidden fixed bottom-0 left-0 right-0 p-4 bg-surface-base border-t border-border-base flex gap-3 z-[var(--z-bottom-nav)]">
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                className="flex-1 py-3 bg-surface-raised border border-border-base rounded-xl font-semibold hover:bg-surface-overlay transition-all active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-[var(--wine)]"
              >
                Discard & Exit
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle>
                <AlertDialogDescription>
                  Unsaved edits and pending uploads will be discarded. Any saved text draft stays in
                  your library.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep editing</AlertDialogCancel>
                <AlertDialogAction onClick={handleDiscardAndExit}>Discard & Exit</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <Button
            onClick={handleSubmit}
            disabled={!canPublish || busy}
            variant="gradient"
            className="flex-1 py-3 text-white rounded-xl font-semibold disabled:opacity-40 :scale-95 focus-visible:ring-2 focus-visible:ring-[var(--wine)] disabled:shadow-none"
            data-testid="submit-button-mobile"
          >
            {isSaving ? "Submitting..." : "Publish"}
          </Button>
        </div>
      </div>
    </PageShell>
  );
}
