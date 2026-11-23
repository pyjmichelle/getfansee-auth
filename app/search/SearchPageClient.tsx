"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import { useRouter, useSearchParams } from "next/navigation";
import { CheckCircle2, Grid3X3, Rows3, Search } from "@/lib/icons";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { DEFAULT_AVATAR_CREATOR, DEFAULT_AVATAR_FAN } from "@/lib/image-fallbacks";
import { type Creator } from "@/lib/types";
import { PageShell } from "@/components/page-shell";
import { useAuth } from "@/contexts/auth-context";
import { useSkeletonMetric } from "@/hooks/use-skeleton-metric";

type ViewMode = "grid" | "list";

type ExploreCreator = {
  id: string;
  name: string;
  username: string;
  bio: string;
  avatar: string;
  coverImage: string;
  subscriberCount: number | null;
  postCount: number | null;
  verified?: boolean;
  isSubscribed?: boolean;
};

function mapApiCreator(
  creator: Creator & {
    username?: string;
    subscriber_count?: number;
    post_count?: number;
    is_verified?: boolean;
  }
): ExploreCreator {
  return {
    id: creator.id,
    name: creator.display_name || "Creator",
    username: creator.username || "",
    bio: creator.bio || "",
    avatar: creator.avatar_url || DEFAULT_AVATAR_CREATOR,
    coverImage: "/images/placeholders/post-media-1-pc.jpg",
    subscriberCount: typeof creator.subscriber_count === "number" ? creator.subscriber_count : null,
    postCount: typeof creator.post_count === "number" ? creator.post_count : null,
    verified: creator.is_verified === true,
  };
}

export default function SearchPageClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const auth = useAuth();
  const initialQuery = searchParams?.get("q") || "";

  const [query, setQuery] = useState(initialQuery);
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const [isSearching, setIsSearching] = useState(initialQuery.trim().length >= 2);
  const [hasSearched, setHasSearched] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const [isUserLoading, setIsUserLoading] = useState(true);
  const [creators, setCreators] = useState<ExploreCreator[]>([]);
  const [currentUser, setCurrentUser] = useState<{
    username: string;
    avatar?: string;
    role: "fan" | "creator";
  } | null>(null);
  useSkeletonMetric("search_page", isUserLoading);

  useEffect(() => {
    if (!auth.authenticated || !auth.user) {
      setCurrentUser({
        username: "guest",
        avatar: DEFAULT_AVATAR_FAN,
        role: "fan",
      });
      setIsUserLoading(false);
      return;
    }

    setCurrentUser({
      username: auth.profile?.display_name || auth.user.email.split("@")[0] || "user",
      avatar: auth.profile?.avatar_url || DEFAULT_AVATAR_FAN,
      role: (auth.profile?.role || "fan") as "fan" | "creator",
    });
    setIsUserLoading(false);
  }, [auth.authenticated, auth.user, auth.profile]);

  const performSearch = useCallback(async (value: string) => {
    const normalized = value.trim();
    searchAbortRef.current?.abort();
    setSearchError(null);
    setHasSearched(false);
    setCreators([]);
    if (normalized.length < 2) {
      setIsSearching(false);
      return;
    }
    const controller = new AbortController();
    searchAbortRef.current = controller;
    setIsSearching(true);
    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(normalized)}&type=creators`, {
        signal: controller.signal,
      });
      const data = await res.json();
      if (!res.ok || data?.success !== true || !Array.isArray(data.creators))
        throw new Error("Search unavailable");
      if (!controller.signal.aborted) {
        setCreators(data.creators.map(mapApiCreator));
        setHasSearched(true);
      }
    } catch {
      if (!controller.signal.aborted) setSearchError("Search is unavailable. Please try again.");
    } finally {
      if (searchAbortRef.current === controller && !controller.signal.aborted)
        setIsSearching(false);
    }
  }, []);

  useEffect(() => {
    setQuery(initialQuery);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    void performSearch(initialQuery);
    return () => {
      searchAbortRef.current?.abort();
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [initialQuery, performSearch]);

  const hasSearchQuery = query.trim().length >= 2;
  const showEmptyState =
    hasSearchQuery && hasSearched && !isSearching && !searchError && creators.length === 0;
  const displayedCreators = creators;

  if (isUserLoading || !currentUser) {
    return <div className="min-h-dvh bg-bg-base" />;
  }

  return (
    // noPadding: this page owns its own max-w-7xl + padding below — the
    // PageShell default (max-w-4xl + px-4/6) was silently capping it to 896px
    // and double-padding it, so the 3-column featured grid never got the
    // width it was actually designed for.
    <PageShell user={currentUser} noPadding>
      <div className="max-w-7xl mx-auto px-3 md:px-5" data-testid="search-page">
        {/* Hero search section */}
        <section className="py-8 md:py-12 text-center">
          <h1 className="font-serif text-h1 md:text-[32px] text-white mb-2">Discover Creators</h1>
          <p className="text-small text-text-muted mb-6 max-w-md mx-auto">
            Explore exclusive content from talented creators around the world
          </p>

          {/* Search bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              performSearch(query);
              router.push(`/search?q=${encodeURIComponent(query)}`);
            }}
            className="relative max-w-lg mx-auto"
          >
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 size-[14px] text-text-muted pointer-events-none" />
            <input
              data-testid="search-input"
              value={query}
              onChange={(e) => {
                const val = e.target.value;
                setQuery(val);
                searchAbortRef.current?.abort();
                setCreators([]);
                setHasSearched(false);
                setSearchError(null);
                setIsSearching(val.trim().length >= 2);
                if (debounceRef.current) clearTimeout(debounceRef.current);
                debounceRef.current = setTimeout(() => {
                  performSearch(val);
                }, 300);
              }}
              onFocus={() => setIsSearchFocused(true)}
              onBlur={() => setIsSearchFocused(false)}
              placeholder={isSearchFocused ? "" : "Search creators by nickname..."}
              className="glass-input w-full h-10 pl-9 pr-4 text-small text-white placeholder:text-text-muted"
            />
          </form>

          {isSearching && <p className="mt-2 text-tiny text-text-muted">Searching...</p>}
        </section>

        {!hasSearchQuery && !isSearching && (
          <p className="text-small text-text-muted text-center mb-8">
            Enter at least two characters, or{" "}
            <a className="underline" href="/creators">
              browse creators
            </a>
            .
          </p>
        )}
        {searchError && (
          <div role="alert" className="glass-card p-5 mb-5 text-center">
            <p>{searchError}</p>
            <Button className="mt-3" onClick={() => void performSearch(query)}>
              Retry search
            </Button>
          </div>
        )}

        {/* Filters row */}
        <section className="flex flex-wrap items-center justify-between gap-3 mb-5">
          <p className="text-small text-text-muted">Creator results</p>
          <div className="flex items-center gap-1 p-1 rounded-lg bg-white/5 border border-white/8">
            <button
              onClick={() => setViewMode("grid")}
              aria-label="Grid view"
              aria-pressed={viewMode === "grid"}
              className={`size-11 flex items-center justify-center rounded-md transition-colors ${viewMode === "grid" ? "bg-[var(--wine)] text-white" : "text-text-muted hover:text-white"}`}
            >
              <Grid3X3 className="size-[13px]" />
            </button>
            <button
              onClick={() => setViewMode("list")}
              aria-label="List view"
              aria-pressed={viewMode === "list"}
              className={`size-11 flex items-center justify-center rounded-md transition-colors ${viewMode === "list" ? "bg-[var(--wine)] text-white" : "text-text-muted hover:text-white"}`}
            >
              <Rows3 className="size-[13px]" />
            </button>
          </div>
        </section>

        {/* Empty state */}
        {showEmptyState && (
          <div
            className="flex flex-col items-center justify-center py-16 text-center"
            data-testid="search-empty"
          >
            <div className="w-16 h-16 rounded-full bg-white/5 flex items-center justify-center mb-4">
              <Search className="size-7 text-text-muted" />
            </div>
            <p className="text-[15px] font-semibold text-white mb-1">No creators found</p>
            <p className="text-small text-text-muted max-w-xs">
              Try a different nickname to find creators you love.
            </p>
          </div>
        )}

        {/* Creator grid/list */}
        {!showEmptyState && !searchError && !isSearching && (
          <section
            className={
              viewMode === "grid"
                ? "grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3"
                : "space-y-2.5"
            }
            data-testid="search-results"
          >
            {displayedCreators.map((c) =>
              viewMode === "grid" ? (
                <article
                  key={c.id}
                  className="glass-card rounded-[var(--radius-md)] overflow-hidden cursor-pointer hover:border-[var(--wine)]/30 transition-all group card-interactive"
                  onClick={() => router.push(`/creator/${c.id}`)}
                >
                  <div className="relative h-36 overflow-hidden">
                    <Image
                      src={c.coverImage}
                      alt=""
                      fill
                      className="object-cover group-hover:scale-105 transition-transform duration-300"
                      sizes="(max-width: 768px) 50vw, 25vw"
                    />
                    <div className="absolute inset-0 bg-gradient-to-b from-transparent to-black/40" />
                    {c.verified && (
                      <div className="absolute top-2 right-2 size-5 rounded-full bg-[var(--wine)] flex items-center justify-center">
                        <CheckCircle2 className="size-[10px] text-white" />
                      </div>
                    )}
                  </div>
                  <div className="p-3">
                    <div className="flex items-center gap-2 -mt-5 mb-2">
                      <Avatar className="size-8 ring-2 ring-bg-base">
                        <AvatarImage src={c.avatar} />
                        <AvatarFallback className="text-[10px]">{c.name[0]}</AvatarFallback>
                      </Avatar>
                    </div>
                    <p className="text-tiny font-semibold text-white truncate">{c.name}</p>
                    {c.username && (
                      <p className="text-[10px] text-text-muted mb-1">@{c.username}</p>
                    )}
                    <p className="text-[10px] text-text-secondary line-clamp-2 mb-2.5">{c.bio}</p>
                    <div className="flex items-center justify-between text-[10px] text-text-muted mb-2.5">
                      {c.subscriberCount !== null && (
                        <span>{c.subscriberCount.toLocaleString()} subs</span>
                      )}
                      {c.postCount !== null && <span>{c.postCount} posts</span>}
                    </div>
                    <Button
                      variant={c.isSubscribed ? "outline" : "violet"}
                      size="xs"
                      className="w-full"
                      onClick={(e) => {
                        e.stopPropagation();
                        router.push(`/creator/${c.id}`);
                      }}
                    >
                      View Profile
                    </Button>
                  </div>
                </article>
              ) : (
                <article
                  key={c.id}
                  className="glass-card rounded-[var(--radius-md)] overflow-hidden flex gap-3 p-3 cursor-pointer hover:border-[var(--wine)]/30 transition-all"
                  onClick={() => router.push(`/creator/${c.id}`)}
                >
                  <Avatar className="size-10 shrink-0 ring-1 ring-[var(--wine)]/20">
                    <AvatarImage src={c.avatar} />
                    <AvatarFallback>{c.name[0]}</AvatarFallback>
                  </Avatar>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 mb-0.5">
                      <p className="text-small font-semibold text-white truncate">{c.name}</p>
                      {c.verified && (
                        <CheckCircle2 className="size-[12px] text-wine-text shrink-0" />
                      )}
                    </div>
                    {c.username && <p className="text-tiny text-text-muted mb-1">@{c.username}</p>}
                    <p className="text-tiny text-text-secondary line-clamp-1">{c.bio}</p>
                    <p className="text-[10px] text-text-muted mt-1">
                      {c.subscriberCount !== null
                        ? `${c.subscriberCount.toLocaleString()} subscribers`
                        : ""}
                      {c.postCount !== null ? ` ${c.postCount} posts` : ""}
                    </p>
                  </div>
                  <div className="shrink-0 flex flex-col items-end gap-1.5">
                    <Button
                      variant={c.isSubscribed ? "outline" : "violet"}
                      size="xs"
                      onClick={(e) => {
                        e.stopPropagation();
                        router.push(`/creator/${c.id}`);
                      }}
                    >
                      View Profile
                    </Button>
                  </div>
                </article>
              )
            )}
          </section>
        )}
      </div>
    </PageShell>
  );
}
