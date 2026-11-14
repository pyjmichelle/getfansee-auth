"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { PageShell } from "@/components/page-shell";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { FoundingCreatorBadge } from "@/components/founding-creator-badge";
import { VerifiedBadge } from "@/components/verified-badge";
import { CREATOR_CATEGORIES } from "@/lib/constants/creator-categories";
import { DEFAULT_AVATAR_CREATOR } from "@/lib/image-fallbacks";
import { useAuth } from "@/contexts/auth-context";
import { Analytics } from "@/lib/analytics";
import { Users, FileText, Sparkles, X, Search, ArrowUpRight } from "@/lib/icons";
import "./discover-v6.css";

interface DirectoryCreator {
  id: string;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
  is_verified: boolean;
  is_founding_creator: boolean;
  category: string | null;
  tags: { name: string; slug: string }[];
  follower_count: number;
  post_count: number;
}

interface TagOption {
  name: string;
  slug: string;
}

type Sort = "featured" | "trending" | "newest";
const PREF_TAGS_KEY = "gfs_pref_tags";
const QUIZ_DISMISSED_KEY = "gfs_pref_quiz_dismissed";
const SORT_OPTIONS: { value: Sort; label: string }[] = [
  { value: "featured", label: "Featured" },
  { value: "trending", label: "Trending" },
  { value: "newest", label: "New" },
];

function formatCount(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
  return count.toLocaleString();
}

export default function CreatorsDirectoryClient() {
  const searchParams = useSearchParams();
  const { profile } = useAuth();
  const user = profile
    ? {
        username: profile.display_name || "user",
        role: (profile.role || "fan") as "fan" | "creator",
        avatar: profile.avatar_url || undefined,
      }
    : null;

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [creators, setCreators] = useState<DirectoryCreator[]>([]);
  const [availableTags, setAvailableTags] = useState<TagOption[]>([]);
  const [category, setCategory] = useState(searchParams?.get("category") || "");
  const [selectedTags, setSelectedTags] = useState<string[]>(() =>
    (searchParams?.get("tags") || "").split(",").filter(Boolean)
  );
  const [sort, setSort] = useState<Sort>("featured");
  const [search, setSearch] = useState("");
  const [showQuiz, setShowQuiz] = useState(false);
  const [quizPicks, setQuizPicks] = useState<string[]>([]);
  const [reload, setReload] = useState(0);
  const requestVersion = useRef(0);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(PREF_TAGS_KEY);
      if (saved) {
        const tags: unknown = JSON.parse(saved);
        if (Array.isArray(tags) && tags.length > 0 && selectedTags.length === 0) {
          setSelectedTags(tags.filter((tag): tag is string => typeof tag === "string"));
        }
        return;
      }
      if (!window.localStorage.getItem(QUIZ_DISMISSED_KEY) && selectedTags.length === 0) {
        setShowQuiz(true);
      }
    } catch {
      // Preference storage is optional; browsing remains available.
    }
    // Preferences are restored once, rather than overriding subsequent filter choices.
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const version = ++requestVersion.current;
    setIsLoading(true);
    setLoadError(false);

    async function load() {
      try {
        const params = new URLSearchParams({ sort });
        if (category) params.set("category", category);
        if (selectedTags.length) params.set("tags", selectedTags.join(","));
        const response = await fetch(`/api/creators/directory?${params}`, {
          signal: controller.signal,
        });
        const data = response.ok ? await response.json() : null;
        if (controller.signal.aborted || version !== requestVersion.current) return;
        if (!data?.success || !Array.isArray(data.creators))
          throw new Error("directory unavailable");
        setCreators(data.creators);
        setAvailableTags(Array.isArray(data.availableTags) ? data.availableTags : []);
      } catch {
        if (!controller.signal.aborted && version === requestVersion.current) setLoadError(true);
      } finally {
        if (!controller.signal.aborted && version === requestVersion.current) setIsLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [category, selectedTags, sort, reload]);

  const clearFilters = useCallback(() => {
    setCategory("");
    setSelectedTags([]);
  }, []);

  const toggleTag = (slug: string) => {
    setSelectedTags((previous) =>
      previous.includes(slug) ? previous.filter((value) => value !== slug) : [...previous, slug]
    );
    Analytics.track("directory_tag_filtered", { tag: slug });
  };

  const closeQuiz = (save: boolean) => {
    try {
      window.localStorage.setItem(QUIZ_DISMISSED_KEY, "1");
      if (save) window.localStorage.setItem(PREF_TAGS_KEY, JSON.stringify(quizPicks));
    } catch {
      // An unavailable local store must not prevent changing the filters.
    }
    if (save && quizPicks.length) setSelectedTags(quizPicks);
    setShowQuiz(false);
    Analytics.track(save ? "preference_quiz_completed" : "preference_quiz_dismissed", {
      ...(save ? { tags: quizPicks, count: quizPicks.length } : {}),
    });
  };

  const hasFilters = Boolean(category || selectedTags.length);
  const query = search.trim().toLocaleLowerCase();
  const visibleCreators = useMemo(
    () =>
      creators.filter((creator) =>
        [
          creator.display_name,
          creator.bio,
          creator.category,
          ...creator.tags.map((tag) => tag.name),
        ]
          .filter(Boolean)
          .join(" ")
          .toLocaleLowerCase()
          .includes(query)
      ),
    [creators, query]
  );

  return (
    <PageShell
      user={user}
      maxWidth="6xl"
      className="gfs-v6 gfs-discover"
      mainClassName="gfs-directory-main"
    >
      <section className="gfs-directory" aria-labelledby="discover-title">
        <header className="gfs-directory-heading">
          <span className="gfs-eyebrow">Find your people</span>
          <h1 id="discover-title">Discover</h1>
          <p>Explore creators by category and the things you love.</p>
        </header>

        <div className="gfs-search-wrap">
          <label htmlFor="creator-search" className="sr-only">
            Search current creator results
          </label>
          <Search size={19} aria-hidden="true" />
          <input
            id="creator-search"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search creators in these results…"
            aria-describedby="creator-search-help"
            maxLength={200}
          />
          {search && (
            <button
              className="gfs-icon-button"
              onClick={() => setSearch("")}
              aria-label="Clear search"
            >
              <X size={18} aria-hidden="true" />
            </button>
          )}
        </div>
        <p id="creator-search-help" className="gfs-search-help">
          Search the current results by name, interests or bio.
        </p>

        <div className="gfs-chip-row gfs-sort-row" role="group" aria-label="Sort creators">
          {SORT_OPTIONS.map((option) => (
            <button
              key={option.value}
              className="gfs-chip"
              aria-pressed={sort === option.value}
              onClick={() => setSort(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>

        {showQuiz && availableTags.length > 0 && (
          <section
            className="gfs-quiz"
            aria-labelledby="preferences-title"
            data-testid="preference-quiz"
          >
            <button
              className="gfs-icon-button gfs-quiz-dismiss"
              onClick={() => closeQuiz(false)}
              aria-label="Dismiss preferences quiz"
            >
              <X size={18} aria-hidden="true" />
            </button>
            <div className="gfs-quiz-title">
              <Sparkles size={18} aria-hidden="true" />
              <h2 id="preferences-title">What are you into?</h2>
            </div>
            <p>Pick a few interests to tailor your directory.</p>
            <div className="gfs-chip-row gfs-wrap" role="group" aria-label="Preferred interests">
              {availableTags.slice(0, 12).map((tag) => (
                <button
                  key={tag.slug}
                  className="gfs-chip"
                  aria-pressed={quizPicks.includes(tag.slug)}
                  onClick={() =>
                    setQuizPicks((previous) =>
                      previous.includes(tag.slug)
                        ? previous.filter((value) => value !== tag.slug)
                        : [...previous, tag.slug]
                    )
                  }
                >
                  {tag.name}
                </button>
              ))}
            </div>
            <button
              className="gfs-primary-button"
              onClick={() => closeQuiz(true)}
              data-testid="preference-quiz-save"
            >
              {quizPicks.length ? `Show me these (${quizPicks.length})` : "Skip for now"}
            </button>
          </section>
        )}

        <div className="gfs-filter-heading">
          <h2>Categories</h2>
          {hasFilters && (
            <button className="gfs-text-button" onClick={clearFilters}>
              Clear filters
            </button>
          )}
        </div>
        <div className="gfs-chip-row" role="group" aria-label="Creator categories">
          <button className="gfs-chip" aria-pressed={!category} onClick={() => setCategory("")}>
            All
          </button>
          {CREATOR_CATEGORIES.map((option) => (
            <button
              key={option}
              className="gfs-chip"
              aria-pressed={category === option}
              onClick={() => setCategory(category === option ? "" : option)}
            >
              {option}
            </button>
          ))}
        </div>
        {availableTags.length > 0 && (
          <div className="gfs-chip-row gfs-tag-row" role="group" aria-label="Creator interests">
            {availableTags.map((tag) => (
              <button
                key={tag.slug}
                className="gfs-chip gfs-tag"
                aria-pressed={selectedTags.includes(tag.slug)}
                onClick={() => toggleTag(tag.slug)}
              >
                #{tag.name}
              </button>
            ))}
          </div>
        )}

        <div className="gfs-results" aria-busy={isLoading}>
          {isLoading ? (
            <div role="status" data-testid="creators-grid-loading">
              <span className="sr-only">Loading creators…</span>
              <div className="gfs-creator-grid gfs-skeleton-grid" aria-hidden="true">
                {[1, 2, 3, 4, 5, 6].map((key) => (
                  <div key={key} className="gfs-skeleton" />
                ))}
              </div>
            </div>
          ) : loadError ? (
            <div className="gfs-async-state" role="alert" aria-label="Creator directory error">
              <h2>Couldn&apos;t load creators</h2>
              <p>Please check your connection and try again.</p>
              <button
                className="gfs-primary-button"
                onClick={() => setReload((value) => value + 1)}
              >
                Try again
              </button>
            </div>
          ) : visibleCreators.length === 0 ? (
            <div className="gfs-async-state" role="status" data-testid="creators-empty">
              <Users size={32} aria-hidden="true" />
              <h2>{query ? "No search matches" : "No creators found"}</h2>
              <p>
                {query
                  ? "Try a different search in these results."
                  : hasFilters
                    ? "Try removing some filters to see more creators."
                    : "New creators are joining. Check back soon."}
              </p>
              {query ? (
                <button className="gfs-primary-button" onClick={() => setSearch("")}>
                  Clear search
                </button>
              ) : hasFilters ? (
                <button className="gfs-primary-button" onClick={clearFilters}>
                  Clear filters
                </button>
              ) : null}
            </div>
          ) : (
            <>
              <p className="gfs-result-count" role="status">
                {visibleCreators.length} {visibleCreators.length === 1 ? "creator" : "creators"}
                {query ? " matching your search" : " in these results"}
              </p>
              <div className="gfs-creator-grid" data-testid="creators-grid">
                {visibleCreators.map((creator) => (
                  <Link
                    className="gfs-creator-link"
                    aria-label={`View ${creator.display_name || "Creator"} profile`}
                    key={creator.id}
                    href={`/creator/${creator.id}`}
                    onClick={() =>
                      Analytics.track("directory_creator_clicked", { creator_id: creator.id })
                    }
                  >
                    <article className="gfs-creator-card" data-testid="creator-directory-card">
                      <div className="gfs-creator-identity">
                        <Avatar className="gfs-creator-avatar">
                          <AvatarImage src={creator.avatar_url || DEFAULT_AVATAR_CREATOR} alt="" />
                          <AvatarFallback>
                            {(creator.display_name?.[0] || "C").toUpperCase()}
                          </AvatarFallback>
                        </Avatar>
                        <div className="gfs-creator-name-wrap">
                          <div className="gfs-creator-name">
                            <h2>{creator.display_name || "Creator"}</h2>
                            {creator.is_verified && <VerifiedBadge size={16} />}
                            {creator.is_founding_creator && <FoundingCreatorBadge size={15} />}
                          </div>
                          {creator.category && (
                            <p className="gfs-creator-category">{creator.category}</p>
                          )}
                        </div>
                      </div>
                      {creator.bio && <p className="gfs-creator-bio">{creator.bio}</p>}
                      {creator.tags.length > 0 && (
                        <div className="gfs-creator-tags">
                          {creator.tags.slice(0, 4).map((tag) => (
                            <span key={tag.slug}>#{tag.name}</span>
                          ))}
                        </div>
                      )}
                      <div className="gfs-creator-stats">
                        <span>
                          <Users size={14} aria-hidden="true" />
                          {formatCount(creator.follower_count)} followers
                        </span>
                        <span>
                          <FileText size={14} aria-hidden="true" />
                          {formatCount(creator.post_count)} posts
                        </span>
                      </div>
                      <span className="gfs-view-profile">
                        View profile <ArrowUpRight size={16} aria-hidden="true" />
                      </span>
                    </article>
                  </Link>
                ))}
              </div>
            </>
          )}
        </div>

        {!isLoading && (
          <aside className="gfs-creator-invite">
            <div>
              <h2>Share what you create</h2>
              <p>Set up your creator profile and explore the tools available to you.</p>
            </div>
            <Link href="/creator/upgrade" className="gfs-primary-button">
              Become a Creator
            </Link>
          </aside>
        )}
      </section>
    </PageShell>
  );
}
