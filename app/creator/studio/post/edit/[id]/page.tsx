"use client";

import { useState, useEffect } from "react";
import { useRouter, useParams } from "next/navigation";
import { PageShell } from "@/components/page-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { type Post } from "@/lib/types";
import { toast } from "sonner";
import { MultiMediaUpload } from "@/components/multi-media-upload";
import { MAX_MEDIA_FILES, type MediaFile } from "@/lib/media-contract";
import { deleteFile } from "@/lib/storage";
import { MediaAsset } from "@/components/media-display";
import { Lock } from "@/lib/icons";
import { useAuth } from "@/contexts/auth-context";

export default function EditPostPage() {
  const router = useRouter();
  const auth = useAuth();
  const params = useParams();
  const postId = (params?.id as string) || "";

  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<{
    username: string;
    role: "fan" | "creator";
    avatar?: string;
  } | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [post, setPost] = useState<Post | null>(null);

  const [formData, setFormData] = useState({
    title: "",
    content: "",
  });
  const [mediaFiles, setMediaFiles] = useState<MediaFile[]>([]);
  const [isMediaUploading, setIsMediaUploading] = useState(false);

  useEffect(() => {
    const loadData = async () => {
      try {
        setIsLoading(true);
        setError(null);

        if (!auth.authenticated || !auth.user) {
          router.push("/auth");
          return;
        }

        setCurrentUserId(auth.user.id);

        if (auth.profile) {
          setCurrentUser({
            username: auth.profile.display_name || "user",
            role: (auth.profile.role || "fan") as "fan" | "creator",
            avatar: auth.profile.avatar_url || undefined,
          });

          if (auth.profile.role !== "creator") {
            router.push("/home");
            return;
          }
        }

        const response = await fetch(`/api/posts/${postId}`);
        if (!response.ok) {
          if (response.status === 404) {
            setError("Post not found");
          } else if (response.status === 403) {
            setError("Not authorized to edit this post");
          } else {
            setError("Failed to load. Please try again");
          }
          return;
        }

        const data = await response.json();
        const postData = data.post;
        if (!postData) {
          setError("Post not found");
          return;
        }

        if (postData.creator_id !== auth.user.id) {
          setError("Not authorized to edit this post");
          return;
        }
        if (data.canView === false || postData.is_locked === true) {
          setError("Verification is required to edit this paid content.");
          return;
        }
        setPost(postData);
        setFormData({
          title: postData.title || "",
          content: postData.content,
        });
      } catch (err) {
        console.error("[edit-post] loadData error:", err);
        setError("Failed to load. Please try again");
      } finally {
        setIsLoading(false);
      }
    };

    if (postId) {
      loadData();
    }
  }, [postId, router, auth.authenticated, auth.user, auth.profile]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (isSaving || isMediaUploading) return;

    if (!currentUserId || !post) {
      setError("User not logged in or post does not exist");
      return;
    }

    if (!formData.content.trim()) {
      setError("Content is required");
      return;
    }

    try {
      setIsSaving(true);
      setError(null);

      const response = await fetch(`/api/posts/${postId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: formData.title.trim(),
          content: formData.content.trim(),
          mediaFiles: mediaFiles.length > 0 ? mediaFiles : undefined,
        }),
      });

      const result = await response.json();

      if (response.ok && result.success) {
        toast.success("Changes saved and submitted for review.");
        setTimeout(() => {
          router.push("/creator/studio/post/list");
        }, 500);
      } else {
        setError(result.error || "Update failed. Please try again.");
      }
    } catch (err) {
      console.error("[edit-post] handleSubmit error:", err);
      setError("Update failed. Please try again.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleCancel = async () => {
    if (isSaving || isMediaUploading) return;
    setIsSaving(true);
    const cancellations = await Promise.allSettled(
      mediaFiles.map((file) => deleteFile(file.uploadId))
    );
    const remaining = mediaFiles.filter((_, index) => {
      const result = cancellations[index];
      return result.status === "rejected" || !result.value;
    });
    setMediaFiles(remaining);
    if (remaining.length > 0) {
      setError("Some pending uploads could not be cancelled. Please retry.");
      setIsSaving(false);
      return;
    }
    router.push("/creator/studio/post/list");
  };

  if (isLoading) {
    return (
      <PageShell user={currentUser} notificationCount={0} maxWidth="2xl">
        <div className="animate-pulse space-y-4 py-8">
          <div className="h-8 w-48 bg-surface-raised rounded"></div>
          <div className="h-64 bg-surface-raised rounded-2xl"></div>
          <div className="h-12 w-full bg-surface-raised rounded-xl"></div>
        </div>
      </PageShell>
    );
  }

  if (error && !post) {
    return (
      <PageShell user={currentUser} notificationCount={0} maxWidth="2xl">
        <div className="section-block py-6">
          <div className="card-block p-6" role="alert" aria-label="Post editing unavailable">
            <div className="text-center">
              <h1 className="text-2xl font-bold text-text-primary mb-4">Error</h1>
              <p className="text-text-secondary mb-6">{error}</p>
              <Button className="min-h-11" onClick={() => router.push("/creator/studio/post/list")}>
                Back to List
              </Button>
            </div>
          </div>
        </div>
      </PageShell>
    );
  }

  if (!post) {
    return null;
  }

  return (
    <PageShell user={currentUser} notificationCount={0} maxWidth="2xl">
      <div className="section-block py-8 md:py-12">
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-text-primary mb-2">Edit Post</h1>
          <p className="text-text-secondary">Edit your content (price and visibility are locked)</p>
          <p className="text-small text-text-secondary mt-2" role="note">
            Saving submits this post for review. Previously approved content will be hidden from
            fans until approved again.
          </p>
        </div>

        {error && (
          <div className="bg-error/10 border border-error/20 rounded-2xl p-6 mb-8">
            <p className="text-error font-medium">Error</p>
            <p className="text-small text-text-secondary mt-1">{error}</p>
          </div>
        )}

        <div className="card-block p-6 md:p-8">
          <form onSubmit={handleSubmit} className="space-y-6">
            {/* Locked Visibility & Price Info */}
            <div className="bg-surface-raised border border-border-base rounded-xl p-4 space-y-3">
              <div className="flex items-center gap-2 text-text-tertiary">
                <Lock className="w-4 h-4" />
                <span className="text-small font-medium">
                  Price and visibility are locked (cannot be modified)
                </span>
              </div>
              <div className="flex items-center gap-3">
                <Badge
                  className={
                    post.visibility === "free"
                      ? "bg-green-500/10 text-green-600 dark:text-green-400 border-green-500/20 rounded-lg"
                      : post.visibility === "subscribers"
                        ? "bg-brand-primary/10 text-wine-text border-brand-primary/20 rounded-lg"
                        : "bg-[var(--premium-tint)] text-[var(--premium)] border-[var(--premium)]/20 rounded-lg"
                  }
                >
                  {post.visibility === "free"
                    ? "Free"
                    : post.visibility === "subscribers"
                      ? "Exclusive"
                      : `Premium $${((post.price_cents || 0) / 100).toFixed(2)}`}
                </Badge>
                {post.visibility === "ppv" && (
                  <span className="text-small text-text-tertiary">
                    Price: ${((post.price_cents || 0) / 100).toFixed(2)}
                  </span>
                )}
              </div>
            </div>

            {/* Title */}
            <div className="space-y-2">
              <Label htmlFor="title">Title (Optional)</Label>
              <Input
                id="title"
                type="text"
                placeholder="Post title"
                value={formData.title}
                onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                disabled={isSaving || isMediaUploading}
              />
            </div>

            {/* Content */}
            <div className="space-y-2">
              <Label htmlFor="content">
                Content <span className="text-error">*</span>
              </Label>
              <Textarea
                id="content"
                placeholder="Write your post content..."
                value={formData.content}
                onChange={(e) => setFormData({ ...formData, content: e.target.value })}
                rows={6}
                required
                disabled={isSaving || isMediaUploading}
              />
            </div>

            {/* Multi Media Upload */}
            <div className="space-y-2">
              <Label>
                Media (Optional, supports multiple files. New uploads will be appended to existing
                media)
              </Label>
              {post.media && post.media.length > 0 && (
                <div className="mb-3 p-3 bg-surface-raised rounded-lg">
                  <p className="text-tiny text-text-tertiary mb-2">
                    Existing media ({post.media.length} file{post.media.length > 1 ? "s" : ""})
                  </p>
                  <p className="text-small text-text-secondary mb-3">
                    Existing attachments are read-only. Removing or reordering attached media is not
                    supported in this version.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {post.media.map((media) => (
                      <div key={media.id} className="text-tiny text-text-tertiary min-w-0">
                        <MediaAsset
                          src={media.media_url}
                          type={media.media_type}
                          alt={media.file_name || "Existing media"}
                          className="w-full h-40 object-contain rounded-lg"
                        />
                        <p className="truncate mt-1">{media.file_name || "media"}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <MultiMediaUpload
                ownerId={currentUserId ?? ""}
                files={mediaFiles}
                onUploadComplete={(files) => {
                  setMediaFiles(files);
                  setError(null);
                }}
                onUploadError={(uploadError) => {
                  setError(uploadError);
                  toast.error(uploadError);
                }}
                maxFiles={Math.max(0, MAX_MEDIA_FILES - (post.media?.length || 0))}
                disabled={isSaving}
                onUploadStateChange={setIsMediaUploading}
              />
              {mediaFiles.length > 0 && (
                <p className="text-tiny text-text-tertiary mt-2">
                  {mediaFiles.length} new file{mediaFiles.length > 1 ? "s" : ""} uploaded (will be
                  appended to existing media)
                </p>
              )}
            </div>

            {/* Actions */}
            <div className="flex gap-3 pt-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleCancel()}
                disabled={isSaving || isMediaUploading}
                className="flex-1 border-border-base bg-surface-base hover:bg-surface-raised rounded-xl"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="default"
                disabled={isSaving || isMediaUploading}
                className="flex-1"
              >
                {isSaving ? "Saving..." : "Save Changes"}
              </Button>
            </div>
          </form>
        </div>
      </div>
    </PageShell>
  );
}
