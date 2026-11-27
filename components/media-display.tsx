"use client";

import { useState } from "react";
import { Lock } from "@/lib/icons";
import { Button } from "@/components/ui/button";
import type { Post } from "@/lib/types";

/** Native media requests keep session cookies and avoid image optimizer caching. */
export function MediaAsset({
  src,
  type,
  alt,
  className = "w-full h-auto object-contain max-h-[600px] rounded-3xl",
  interactive = true,
}: {
  src: string;
  type: "image" | "video";
  alt: string;
  className?: string;
  interactive?: boolean;
}) {
  const fresh = { src, type, failed: false, attempt: 0, loading: true };
  const [state, setState] = useState(fresh);
  // Reset before committing a changed resource, including non-interactive cards.
  // Late events from a previous resource or retry must not poison the new one.
  const current = state.src === src && state.type === type ? state : fresh;
  if (current !== state) setState(current);
  const { failed, attempt, loading } = current;
  const update = (patch: Partial<Pick<typeof fresh, "failed" | "attempt" | "loading">>) => {
    setState((previous) =>
      previous.src === src && previous.type === type && previous.attempt === attempt
        ? { ...previous, ...patch }
        : previous
    );
  };
  // Only application gateways are valid media locators. Legacy URLs fail closed.
  const available = /^\/api\/media\/(?:uploads\/)?[0-9a-f-]+$/i.test(src);
  if (!available || failed) {
    return (
      <div
        className="bg-surface-raised border border-border-base rounded-xl p-4 text-center"
        role="status"
      >
        <p className="text-small text-text-secondary">Media unavailable.</p>
        {available && interactive && (
          <Button
            type="button"
            variant="outline"
            className="min-h-[44px] mt-2"
            onClick={() => {
              update({ attempt: attempt + 1, failed: false, loading: true });
            }}
          >
            Retry media
          </Button>
        )}
      </div>
    );
  }
  const asset =
    type === "image" ? (
      // Authenticated no-store media must bypass the image optimizer.
      <img
        key={`${src}:${attempt}`}
        src={src}
        alt={alt}
        className={className}
        loading="lazy"
        onLoad={() => update({ loading: false })}
        onError={() => update({ failed: true, loading: false })}
      />
    ) : (
      <video
        key={`${src}:${attempt}`}
        src={src}
        controls={interactive}
        playsInline
        preload="metadata"
        className={className}
        aria-label={alt}
        onLoadedMetadata={() => update({ loading: false })}
        onError={() => update({ failed: true, loading: false })}
      >
        Your browser does not support video playback.
      </video>
    );
  return (
    <div className={interactive ? "relative" : "relative w-full h-full"} aria-busy={loading}>
      {asset}
      {loading && (
        <p
          role="status"
          className="absolute inset-0 flex items-center justify-center pointer-events-none text-tiny text-text-secondary"
        >
          Loading media…
        </p>
      )}
    </div>
  );
}

export type MediaDisplayProps = {
  post: Post;
  canView: boolean;
  isCreator: boolean;
  onSubscribe?: () => void;
  onUnlock?: () => void;
  creatorDisplayName?: string;
};

export function MediaDisplay({
  post,
  canView,
  isCreator,
  onSubscribe,
  onUnlock,
  creatorDisplayName,
}: MediaDisplayProps) {
  if (!canView) {
    return (
      <div className="aspect-video rounded-3xl bg-surface-raised border border-border-base flex items-center justify-center p-6">
        <div className="text-center">
          <Lock className="w-8 h-8 mx-auto mb-4" aria-hidden="true" />
          <p className="mb-4 text-small text-text-secondary">
            {post.visibility === "subscribers"
              ? "This content is for subscribers only"
              : `Unlock for $${((post.price_cents || 0) / 100).toFixed(2)}`}
          </p>
          {post.visibility === "subscribers" ? (
            <Button
              type="button"
              onClick={onSubscribe}
              disabled={!onSubscribe}
              className="min-h-[44px]"
              data-testid="media-subscribe-button"
              data-post-id={post.id}
            >
              Subscribe to view
            </Button>
          ) : (
            <Button
              type="button"
              onClick={onUnlock}
              disabled={!onUnlock}
              className="min-h-[44px]"
              data-testid="media-unlock-button"
              data-post-id={post.id}
            >
              Unlock for ${((post.price_cents || 0) / 100).toFixed(2)}
            </Button>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {post.media?.length ? (
        post.media.map((media) => (
          <div key={media.id} className="relative rounded-3xl overflow-hidden">
            <MediaAsset
              key={media.media_url}
              src={media.media_url}
              type={media.media_type}
              alt={media.file_name || "Post media"}
            />
            {post.watermark_enabled &&
              !isCreator &&
              creatorDisplayName &&
              media.media_type === "image" && (
                <span className="pointer-events-none absolute bottom-4 right-4 text-white/70 text-small drop-shadow">
                  {creatorDisplayName}
                </span>
              )}
          </div>
        ))
      ) : (
        <p className="rounded-3xl bg-surface-raised border border-border-base p-6 text-center text-small text-text-tertiary">
          No media available.
        </p>
      )}
    </div>
  );
}
