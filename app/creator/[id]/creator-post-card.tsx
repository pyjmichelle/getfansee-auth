"use client";

import Link from "next/link";
import { MediaAsset } from "@/components/media-display";
import { FileText, Lock, Video } from "@/lib/icons";
import { formatUsd } from "@/lib/format";
import type { Post } from "@/lib/types";

/** Entitlement comes from the existing Creator reader. Locked media never mounts. */
export function CreatorPostCard({ post, canView }: { post: Post; canView: boolean }) {
  const media = post.media?.[0];
  const priceKnown =
    typeof post.price_cents === "number" &&
    Number.isSafeInteger(post.price_cents) &&
    post.price_cents >= 0;
  const accessLabel = canView
    ? post.visibility === "free"
      ? "Free post"
      : "Access available"
    : post.visibility === "ppv"
      ? priceKnown
        ? formatUsd(post.price_cents!)
        : "Price unavailable"
      : "Subscribers only";
  return (
    <Link
      href={`/posts/${encodeURIComponent(post.id)}`}
      className="cp-post"
      data-testid="creator-post-card"
    >
      <div className="cp-post-media">
        {!canView ? (
          <div className="cp-locked" data-testid="creator-locked-media">
            <Lock size={24} aria-hidden="true" />
            <span>Locked post</span>
          </div>
        ) : media ? (
          <MediaAsset
            src={media.media_url}
            type={media.media_type}
            alt={post.title || "Post media"}
            interactive={false}
            className="cp-media-asset"
          />
        ) : (
          <div className="cp-text-post">
            <FileText size={28} aria-hidden="true" />
            <span>Text post</span>
          </div>
        )}
        {canView && media?.media_type === "video" && (
          <span className="cp-video">
            <Video size={16} aria-label="Video" />
          </span>
        )}
      </div>
      <div className="cp-post-caption">
        <h3>{post.title || "Untitled post"}</h3>
        <span>{accessLabel}</span>
      </div>
    </Link>
  );
}
