"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import "./creator-profile-v6.css";
import { CreatorPostCard } from "./creator-post-card";
import { useParams, useRouter } from "next/navigation";
import { PageShell } from "@/components/page-shell";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { type Post } from "@/lib/types";
import { useAuth } from "@/contexts/auth-context";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { FileText, Share2, ChevronLeft, Heart, Bookmark, ExternalLink } from "@/lib/icons";
import { VerifiedBadge } from "@/components/verified-badge";
import { FoundingCreatorBadge } from "@/components/founding-creator-badge";
import { NewsletterSignup } from "@/components/newsletter-signup";
import type { PublicExternalLink } from "@/lib/external-links";
import { PaywallModal } from "@/components/paywall-modal";
import { TipModal } from "@/components/tip-modal";
import { SupportBlock } from "@/components/support-block";
import { toast } from "sonner";
import { Analytics } from "@/lib/analytics";
import { ErrorState } from "@/components/error-state";
import { DEFAULT_AVATAR_CREATOR } from "@/lib/image-fallbacks";
import { formatUsd, formatCountCompact } from "@/lib/format";

/* -------------------------------------------------------------------------- */
/* Constants (outside component to avoid re-creation on every render)          */
/* -------------------------------------------------------------------------- */
const CONTENT_FILTERS = ["All", "Photos", "Videos"] as const;

// Alpha: mirrors PaywallModal — no wallet top-up path exists in production,
// so Tip (spends wallet balance) is hidden outside test/dev (server also
// 403s /api/tip as a backstop).
const WALLET_PATH_ACTIVE =
  process.env.NEXT_PUBLIC_TEST_MODE === "true" ||
  process.env.NEXT_PUBLIC_CRYPTO_TOPUP_ENABLED === "true";

/* -------------------------------------------------------------------------- */
/* Skeleton                                                                     */
/* -------------------------------------------------------------------------- */
function CreatorProfileSkeleton() {
  return (
    <>
      {/* Banner */}
      <div className="relative mt-14 h-48 md:h-64">
        <Skeleton className="w-full h-full" />
      </div>
      {/* Avatar + info */}
      <div className="px-4 md:px-6 -mt-12 mb-6">
        <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
          <div className="flex items-end gap-4">
            <Skeleton className="w-24 h-24 md:w-28 md:h-28 rounded-2xl flex-shrink-0" />
            <div className="pb-2 space-y-2 min-w-0 flex-1">
              <Skeleton className="h-6 w-40 rounded" />
              <Skeleton className="h-4 w-full max-w-64 rounded" />
            </div>
          </div>
          <Skeleton className="h-10 w-36 rounded-xl hidden md:block" />
        </div>
      </div>
      {/* Stats */}
      <div className="px-4 md:px-6 mb-6 grid grid-cols-3 gap-3">
        {[1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-20 rounded-2xl" />
        ))}
      </div>
      {/* Posts */}
      <div className="px-4 md:px-6 space-y-4">
        {[1, 2].map((i) => (
          <Skeleton key={i} className="h-48 rounded-2xl" />
        ))}
      </div>
    </>
  );
}

export default function CreatorProfilePage() {
  const params = useParams();
  const router = useRouter();
  const creatorId = (params?.id as string) || "";
  // SSR-injected via AuthProvider — synchronously available on first render (P-1).
  const auth = useAuth();
  const viewerId = auth.authenticated && auth.user ? auth.user.id : null;

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [postsError, setPostsError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [creatorProfile, setCreatorProfile] = useState<{
    username?: string | null;
    id: string;
    display_name?: string;
    bio?: string;
    avatar_url?: string;
    is_verified?: boolean;
    is_founding_creator?: boolean;
    category?: string | null;
    external_links?: PublicExternalLink[];
    tags?: string[];
  } | null>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  const [currentUser, setCurrentUser] = useState<{
    username: string;
    role: "fan" | "creator";
    avatar?: string;
  } | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [isSubscribing, setIsSubscribing] = useState(false);
  const [showSubscribeModal, setShowSubscribeModal] = useState(false);
  const subscribeButtonRef = useRef<HTMLButtonElement>(null);
  const [subscriptionPrice, setSubscriptionPrice] = useState<number | null>(null);
  const [postViewStates, setPostViewStates] = useState<Map<string, boolean>>(new Map());
  const [activeTab, setActiveTab] = useState<"posts" | "about">("posts");
  const [selectedFilter, setSelectedFilter] = useState("All");
  const [subscribersCount, setSubscribersCount] = useState<number | null>(null);
  const [showTipModal, setShowTipModal] = useState(false);
  const [tipRefreshKey, setTipRefreshKey] = useState(0);
  const [isFollowing, setIsFollowing] = useState(false);
  const [followersCount, setFollowersCount] = useState<number | null>(null);
  const [isFollowPending, setIsFollowPending] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [isSavePending, setIsSavePending] = useState(false);

  const totalPosts = posts.length;
  const filteredPosts = useMemo(() => {
    if (selectedFilter === "All") return posts;
    if (selectedFilter === "Photos")
      return posts.filter((p) => p.media?.some((media) => media.media_type === "image"));
    if (selectedFilter === "Videos")
      return posts.filter((p) => p.media?.some((media) => media.media_type === "video"));
    return posts;
  }, [posts, selectedFilter]);

  useEffect(() => {
    setCurrentUserId(viewerId);
    setCurrentUser(
      auth.profile
        ? {
            username: auth.profile.display_name || "user",
            role: auth.profile.role === "creator" ? "creator" : "fan",
            avatar: auth.profile.avatar_url || undefined,
          }
        : null
    );
  }, [viewerId, auth.profile]);

  useEffect(() => {
    const controller = new AbortController();
    setIsLoading(true);
    setError(null);
    setPostsError(null);
    setCreatorProfile(null);
    setPosts([]);
    setPostViewStates(new Map());
    setSubscribersCount(null);
    setFollowersCount(null);
    setSubscriptionPrice(null);
    setIsSubscribed(false);
    setIsFollowing(false);
    setIsSaved(false);
    const loadData = async () => {
      try {
        const get = (url: string) => fetch(url, { signal: controller.signal });
        const [statusResponse, creatorResponse, followResponse, savedResponse, postsResponse] =
          await Promise.all([
            viewerId && viewerId !== creatorId
              ? get(`/api/subscription/status?creatorId=${encodeURIComponent(creatorId)}`)
              : Promise.resolve(null),
            get(`/api/creator/${encodeURIComponent(creatorId)}`),
            get(`/api/follow?creatorId=${encodeURIComponent(creatorId)}`),
            viewerId && viewerId !== creatorId
              ? get(`/api/save/creator?creatorId=${encodeURIComponent(creatorId)}`)
              : Promise.resolve(null),
            get(`/api/creator/${encodeURIComponent(creatorId)}/posts`),
          ]);
        if (!creatorResponse.ok) {
          if (!controller.signal.aborted)
            setError(
              creatorResponse.status === 404
                ? "Creator not found"
                : "Could not load this creator. Please try again."
            );
          return;
        }
        const creatorData = await creatorResponse.json();
        const creator = creatorData?.creator;
        if (!creator || creator.id !== creatorId) throw new Error("Invalid creator response");
        const optionalJson = (response: Response | null) =>
          response?.ok ? response.json().catch(() => null) : Promise.resolve(null);
        const [statusData, followData, savedData, postsData] = await Promise.all([
          optionalJson(statusResponse),
          optionalJson(followResponse),
          optionalJson(savedResponse),
          optionalJson(postsResponse),
        ]);
        if (controller.signal.aborted) return;
        setIsSubscribed(statusData?.isSubscribed === true);
        setIsFollowing(followData?.following === true);
        setFollowersCount(
          typeof followData?.count === "number" &&
            Number.isFinite(followData.count) &&
            followData.count >= 0
            ? followData.count
            : null
        );
        setIsSaved(savedData?.saved === true);
        if (postsResponse.ok && Array.isArray(postsData?.posts)) {
          setPosts(postsData.posts);
          setPostViewStates(
            new Map(
              postsData.posts.map((post: Post) => [
                post.id,
                postsData.unlockedStates?.[post.id] === true,
              ])
            )
          );
        } else {
          setPostsError(
            postsResponse.status === 401 || postsResponse.status === 403
              ? "Sign in to view this creator's posts."
              : "Could not load posts. Please try again."
          );
        }
        setCreatorProfile({
          id: creator.id,
          display_name: creator.display_name,
          username: typeof creator.username === "string" ? creator.username : null,
          bio: creator.bio,
          avatar_url: creator.avatar_url,
          is_verified: creator.is_verified === true,
          is_founding_creator: creator.is_founding_creator === true,
          category: creator.category ?? null,
          external_links: creator.external_links ?? [],
          tags: creator.tags ?? [],
        });
        if (
          typeof creator.subscription_price_cents === "number" &&
          Number.isFinite(creator.subscription_price_cents) &&
          creator.subscription_price_cents >= 0
        )
          setSubscriptionPrice(creator.subscription_price_cents / 100);
        const count = creator.subscribers_count ?? creator.subscriber_count;
        setSubscribersCount(
          typeof count === "number" && Number.isFinite(count) && count >= 0 ? count : null
        );
        Analytics.creatorProfileViewed(creatorId);
        void fetch(`/api/creators/${encodeURIComponent(creatorId)}/view`, {
          method: "POST",
          signal: controller.signal,
        }).catch(() => {});
      } catch {
        if (!controller.signal.aborted) setError("Could not load this creator. Please try again.");
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    };
    if (creatorId) void loadData();
    else {
      setError("Creator not found");
      setIsLoading(false);
    }
    return () => controller.abort();
  }, [creatorId, viewerId, retryKey]);

  const reloadPosts = async () => {
    const postsResponse = await fetch(`/api/creator/${creatorId}/posts`);
    if (postsResponse.ok) {
      const postsData = await postsResponse.json();
      setPosts(postsData.posts || []);
      const states = new Map<string, boolean>();
      for (const post of postsData.posts || []) {
        states.set(post.id, postsData.unlockedStates?.[post.id] || false);
      }
      setPostViewStates(states);
    }
  };

  // Opens the PaywallModal for user to confirm subscription
  const handleSubscribe = () => {
    setShowSubscribeModal(true);
  };

  // Called by PaywallModal.onSuccess after user confirms
  const confirmSubscribe = async () => {
    setIsSubscribing(true);
    try {
      const response = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ creatorId }),
      });
      const data = await response.json();
      if (response.ok && data.success) {
        setIsSubscribed(true);
        toast.success(`Subscribed to ${creatorProfile?.display_name || "creator"}!`);
        await reloadPosts();
      } else {
        toast.error(data.error || "Subscription failed. Please try again.");
        throw new Error(data.error || "Subscription failed");
      }
    } catch (err) {
      console.error("[creator] subscribe error", err);
      throw err;
    } finally {
      setIsSubscribing(false);
    }
  };

  const handleCancelSubscription = async () => {
    try {
      setIsSubscribing(true);
      const response = await fetch("/api/subscription/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ creatorId }),
      });
      const data = await response.json();
      if (response.ok && data.success) {
        setIsSubscribed(false);
        await reloadPosts();
      } else {
        toast.error(data.error || "Could not cancel subscription. Please try again.");
      }
    } catch (err) {
      toast.error("Could not cancel subscription. Please try again.");
      console.error("[creator] cancelSubscription error", err);
    } finally {
      setIsSubscribing(false);
    }
  };

  const handleShare = async () => {
    const shareUrl = `${window.location.origin}/creator/${creatorId}`;
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ url: shareUrl, title: creatorProfile?.display_name ?? "Creator" });
        return;
      } catch {
        // user cancelled or share failed — fall through to clipboard
      }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast.success("Link copied to clipboard!");
    } catch {
      window.prompt("Copy this link:", shareUrl);
    }
  };

  const handleReport = () => {
    router.push(`/report?type=creator&id=${creatorId}`);
  };

  const handleToggleFollow = async () => {
    if (!currentUserId) {
      router.push("/auth");
      return;
    }
    try {
      setIsFollowPending(true);
      const res = isFollowing
        ? await fetch(`/api/follow?creatorId=${creatorId}`, { method: "DELETE" })
        : await fetch("/api/follow", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ creatorId }),
          });
      const data = await res.json();
      if (res.ok && data.success && typeof data.following === "boolean") {
        setIsFollowing(data.following);
        setFollowersCount((prev) =>
          typeof data.count === "number" && Number.isFinite(data.count) && data.count >= 0
            ? data.count
            : prev === null
              ? null
              : Math.max(0, prev + (data.following ? 1 : -1))
        );
        if (data.following) {
          Analytics.track("creator_followed", { creator_id: creatorId });
          toast.success(`Following ${creatorProfile?.display_name || "creator"}`);
        }
      } else {
        toast.error(data.error || "Failed to update follow");
      }
    } catch {
      toast.error("Failed to update follow");
    } finally {
      setIsFollowPending(false);
    }
  };

  const handleToggleSave = async () => {
    if (!currentUserId) {
      router.push("/auth");
      return;
    }
    try {
      setIsSavePending(true);
      const res = isSaved
        ? await fetch(`/api/save/creator?creatorId=${creatorId}`, { method: "DELETE" })
        : await fetch("/api/save/creator", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ creatorId }),
          });
      const data = await res.json();
      if (res.ok && data.success && typeof data.saved === "boolean") {
        setIsSaved(data.saved);
        if (data.saved) {
          Analytics.track("creator_saved", { creator_id: creatorId });
          toast.success("Saved to your list");
        }
      } else {
        toast.error(data.error || "Failed to update saved state");
      }
    } catch {
      toast.error("Failed to update saved state");
    } finally {
      setIsSavePending(false);
    }
  };

  const isOwnProfile = currentUserId === creatorId;

  if (isLoading) {
    return (
      <PageShell
        theme="neutral"
        className="creator-profile-v6"
        user={currentUser}
        notificationCount={0}
        noPadding
      >
        <CreatorProfileSkeleton />
      </PageShell>
    );
  }

  if (error || !creatorProfile) {
    return (
      <PageShell
        theme="neutral"
        className="creator-profile-v6"
        user={currentUser}
        notificationCount={0}
        maxWidth="2xl"
      >
        <div className="py-8">
          <ErrorState
            title={error === "Creator not found" ? "Creator Not Found" : "Unable to load creator"}
            message={error || "This creator does not exist"}
            retry={() => {
              setRetryKey((value) => value + 1);
            }}
            variant="centered"
          />
        </div>
      </PageShell>
    );
  }

  const switchTab = (tab: "posts" | "about") => {
    setActiveTab(tab);
    document.getElementById(`creator-tab-${tab}`)?.focus();
  };

  return (
    <PageShell
      theme="neutral"
      className="creator-profile-v6"
      user={currentUser}
      notificationCount={0}
      noPadding
    >
      <div className="cp-layout">
        <div className="cp-topbar">
          <Button variant="ghost" size="icon" onClick={() => router.back()} aria-label="Go back">
            <ChevronLeft size={20} />
          </Button>
          <span>Creator profile</span>
          <Button
            variant="ghost"
            size="icon"
            onClick={handleShare}
            aria-label="Share profile"
            data-testid="creator-share-btn"
          >
            <Share2 size={18} />
          </Button>
        </div>
        <section className="cp-profile" aria-label="Creator profile">
          <div className="cp-portrait">
            <Avatar className="cp-avatar">
              <AvatarImage
                src={creatorProfile.avatar_url || DEFAULT_AVATAR_CREATOR}
                alt={creatorProfile.display_name || "Creator"}
                className="object-cover"
              />
              <AvatarFallback className="cp-avatar-fallback">
                {creatorProfile.display_name?.[0]?.toUpperCase() || "C"}
              </AvatarFallback>
            </Avatar>
            {!isOwnProfile && (
              <Button
                variant="outline"
                className="cp-follow"
                onClick={handleToggleFollow}
                disabled={isFollowPending}
                aria-pressed={isFollowing}
                aria-label={isFollowing ? "Unfollow this creator" : "Follow this creator for free"}
                data-testid="follow-button"
              >
                <Heart size={18} fill={isFollowing ? "currentColor" : "none"} />
                {isFollowPending ? "Updating…" : isFollowing ? "Following" : "Follow"}
              </Button>
            )}
          </div>
          <div className="cp-identity">
            <div className="cp-name">
              <h1>{creatorProfile.display_name || "Creator"}</h1>
              {creatorProfile.is_verified && <VerifiedBadge size={20} />}
              {creatorProfile.is_founding_creator && <FoundingCreatorBadge size={12} withLabel />}
            </div>
            <div className="cp-metadata">
              {creatorProfile.username && (
                <span data-testid="creator-handle">@{creatorProfile.username}</span>
              )}
              {creatorProfile.category && (
                <span className="cp-category">{creatorProfile.category}</span>
              )}
            </div>
            <dl className="cp-stats">
              <div>
                <dd>{postsError ? "—" : totalPosts}</dd>
                <dt>posts</dt>
              </div>
              <div data-testid="followers-count">
                <dd>{followersCount === null ? "—" : formatCountCompact(followersCount)}</dd>
                <dt>followers</dt>
              </div>
              <div data-testid="subscribers-count">
                <dd>{subscribersCount === null ? "—" : formatCountCompact(subscribersCount)}</dd>
                <dt>subscribers</dt>
              </div>
            </dl>
            {creatorProfile.bio && <p className="cp-bio">{creatorProfile.bio}</p>}
            {!!creatorProfile.tags?.length && (
              <div className="cp-tags">
                {creatorProfile.tags.map((tag) => (
                  <Link key={tag} href={`/tags/${encodeURIComponent(tag)}`}>
                    #{tag}
                  </Link>
                ))}
              </div>
            )}
            {!!creatorProfile.external_links?.length && (
              <div className="cp-external" data-testid="creator-external-links">
                {creatorProfile.external_links.map((link) => (
                  <a
                    key={link.id}
                    href={`/api/link/out?id=${encodeURIComponent(link.id)}`}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    onClick={() =>
                      Analytics.track("external_link_clicked", {
                        creator_id: creatorId,
                        link_id: link.id,
                        label: link.label,
                      })
                    }
                  >
                    <ExternalLink size={15} />
                    {link.label}
                  </a>
                ))}
                <p>External purchases are not handled by GetFanSee.</p>
              </div>
            )}
            <div className="cp-secondary-actions">
              {isOwnProfile ? (
                <Button variant="outline" onClick={() => router.push("/me")}>
                  Edit Profile
                </Button>
              ) : (
                <Button
                  variant="outline"
                  onClick={handleToggleSave}
                  disabled={isSavePending}
                  aria-pressed={isSaved}
                  aria-label={isSaved ? "Remove from saved" : "Save this creator"}
                  data-testid="save-creator-button"
                >
                  <Bookmark size={16} fill={isSaved ? "currentColor" : "none"} />
                  {isSavePending ? "Saving…" : isSaved ? "Saved" : "Save creator"}
                </Button>
              )}
              <Button variant="ghost" onClick={handleReport} data-testid="creator-report">
                Report
              </Button>
            </div>
          </div>
        </section>
        {!isOwnProfile && (
          <aside className="cp-access" aria-label="Creator access">
            <div>
              <h2>{isSubscribed ? "Your subscription" : "Explore this creator"}</h2>
              <p>
                {isSubscribed
                  ? "You are subscribed to this creator."
                  : "Open a post to view its access options."}
              </p>
            </div>
            {isSubscribed ? (
              <Button variant="outline" onClick={handleCancelSubscription} disabled={isSubscribing}>
                {isSubscribing ? "Processing…" : "Unsubscribe"}
              </Button>
            ) : (
              <Button
                ref={subscribeButtonRef}
                onClick={handleSubscribe}
                disabled={isSubscribing || subscriptionPrice === null}
                data-testid="subscribe-button"
                aria-label="Subscribe to this creator"
              >
                {isSubscribing
                  ? "Processing…"
                  : WALLET_PATH_ACTIVE && subscriptionPrice !== null
                    ? `Subscribe for ${formatUsd(Math.round(subscriptionPrice * 100))}/month`
                    : "View Options"}
              </Button>
            )}
            {subscriptionPrice === null && !isSubscribed && (
              <p className="cp-price-note">Subscription price unavailable.</p>
            )}
            {WALLET_PATH_ACTIVE && (
              <SupportBlock
                creatorId={creatorId}
                creatorName={creatorProfile.display_name ?? undefined}
                onTip={() => setShowTipModal(true)}
                refreshKey={tipRefreshKey}
              />
            )}
          </aside>
        )}
        <section className="cp-content" aria-label="Creator content">
          <div className="cp-tabs" role="tablist" aria-label="Creator sections">
            {(["posts", "about"] as const).map((tab) => (
              <button
                key={tab}
                id={`creator-tab-${tab}`}
                role="tab"
                aria-selected={activeTab === tab}
                aria-controls={`creator-panel-${tab}`}
                tabIndex={activeTab === tab ? 0 : -1}
                onClick={() => setActiveTab(tab)}
                onKeyDown={(event) => {
                  if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
                    event.preventDefault();
                    switchTab(
                      event.key === "Home"
                        ? "posts"
                        : event.key === "End"
                          ? "about"
                          : tab === "posts"
                            ? "about"
                            : "posts"
                    );
                  }
                }}
              >
                {tab === "posts" ? "Posts" : "About"}
              </button>
            ))}
          </div>
          <div
            id="creator-panel-posts"
            role="tabpanel"
            aria-labelledby="creator-tab-posts"
            hidden={activeTab !== "posts"}
            tabIndex={0}
          >
            <div className="cp-filters" role="group" aria-label="Content type">
              {CONTENT_FILTERS.map((filter) => (
                <button
                  key={filter}
                  aria-pressed={selectedFilter === filter}
                  onClick={() => setSelectedFilter(filter)}
                >
                  {filter}
                </button>
              ))}
            </div>
            {postsError ? (
              <div className="cp-empty" role="alert">
                <p>{postsError}</p>
                <Button
                  onClick={() =>
                    postsError.startsWith("Sign in")
                      ? router.push("/auth")
                      : setRetryKey((value) => value + 1)
                  }
                >
                  {postsError.startsWith("Sign in") ? "Sign in" : "Retry posts"}
                </Button>
              </div>
            ) : filteredPosts.length === 0 ? (
              <div className="cp-empty">
                <FileText size={28} />
                <h2>
                  {posts.length === 0 ? "No posts yet" : `No ${selectedFilter.toLowerCase()} yet`}
                </h2>
                <p>
                  {posts.length === 0
                    ? "New posts from this creator will appear here."
                    : "Try another content type."}
                </p>
              </div>
            ) : (
              <div className="cp-grid">
                {filteredPosts.map((post) => (
                  <CreatorPostCard
                    key={post.id}
                    post={post}
                    canView={
                      post.visibility === "free" ||
                      post.creator_id === currentUserId ||
                      postViewStates.get(post.id) === true
                    }
                  />
                ))}
              </div>
            )}
          </div>
          <div
            id="creator-panel-about"
            role="tabpanel"
            aria-labelledby="creator-tab-about"
            hidden={activeTab !== "about"}
            tabIndex={0}
            className="cp-about"
          >
            <h2>About {creatorProfile.display_name || "this creator"}</h2>
            <p>{creatorProfile.bio || "No bio yet."}</p>
          </div>
        </section>
        {!viewerId && (
          <div className="cp-newsletter">
            <NewsletterSignup
              source="creator_profile"
              title={`Get notified when ${creatorProfile.display_name || "this creator"} posts`}
              description="Get email updates about new posts."
            />
          </div>
        )}
      </div>
      {/* Subscribe PaywallModal */}
      {!isOwnProfile && creatorProfile && subscriptionPrice !== null && (
        <PaywallModal
          theme="neutral"
          open={showSubscribeModal}
          onOpenChange={setShowSubscribeModal}
          returnFocusRef={subscribeButtonRef}
          type="subscribe"
          creatorName={creatorProfile.display_name || "Creator"}
          creatorAvatar={creatorProfile.avatar_url}
          price={subscriptionPrice}
          billingPeriod="month"
          benefits={["Subscriber posts from this creator"]}
          creatorId={creatorId}
          onSuccess={confirmSubscribe}
        />
      )}

      {/* Tip Modal */}
      {!isOwnProfile && creatorProfile && (
        <TipModal
          theme="neutral"
          open={showTipModal}
          onOpenChange={setShowTipModal}
          creatorId={creatorId}
          creatorName={creatorProfile.display_name ?? undefined}
          onSuccess={() => setTipRefreshKey((k) => k + 1)}
        />
      )}
    </PageShell>
  );
}
