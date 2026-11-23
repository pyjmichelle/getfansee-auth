"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Search, Users, FileText, Loader2, Tag } from "@/lib/icons";
import {
  CommandDialog,
  CommandInput,
  CommandList,
  CommandGroup,
  CommandItem,
} from "@/components/ui/command";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";

interface SearchModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface Creator {
  id: string;
  display_name: string;
  avatar_url?: string;
  bio?: string;
}

interface Post {
  id: string;
  title?: string;
  content: string;
  creator_id: string;
  profiles?: {
    display_name: string;
    avatar_url?: string;
  };
}

interface TagResult {
  id: string;
  name: string;
  category: string;
}

export function SearchModal({ open, onOpenChange }: SearchModalProps) {
  const router = useRouter();
  const [query, setQuery] = React.useState("");
  const [isSearching, setIsSearching] = React.useState(false);
  const [creators, setCreators] = React.useState<Creator[]>([]);
  const [posts, setPosts] = React.useState<Post[]>([]);
  const [tags, setTags] = React.useState<TagResult[]>([]);
  const [hasSearched, setHasSearched] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [retryKey, setRetryKey] = React.useState(0);
  const abortRef = React.useRef<AbortController | null>(null);

  const isTagSearch = query.startsWith("#");

  React.useEffect(() => {
    const controller = new AbortController();
    abortRef.current = controller;
    setCreators([]);
    setPosts([]);
    setTags([]);
    setError(null);
    setHasSearched(false);
    const valid = open && query.trim().length >= 2;
    setIsSearching(valid);
    if (!valid) return () => controller.abort();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(
          isTagSearch ? "/api/tags" : `/api/search?q=${encodeURIComponent(query.trim())}&type=all`,
          { signal: controller.signal }
        );
        const data = await response.json();
        if (!response.ok || data?.success !== true) throw new Error("Search unavailable");
        if (isTagSearch) {
          if (!Array.isArray(data.tags)) throw new Error("Invalid results");
          if (!controller.signal.aborted)
            setTags(
              data.tags.filter((tag: TagResult) =>
                tag.name.toLowerCase().includes(query.slice(1).trim().toLowerCase())
              )
            );
        } else {
          if (!Array.isArray(data.creators) || !Array.isArray(data.posts))
            throw new Error("Invalid results");
          if (!controller.signal.aborted) {
            setCreators(data.creators);
            setPosts(data.posts);
          }
        }
        if (!controller.signal.aborted) setHasSearched(true);
      } catch {
        if (!controller.signal.aborted) setError("Search is unavailable. Please try again.");
      } finally {
        if (!controller.signal.aborted) setIsSearching(false);
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, isTagSearch, open, retryKey]);

  const handleSelectCreator = (creatorId: string) => {
    onOpenChange(false);
    router.push(`/creator/${creatorId}`);
  };

  const handleSelectPost = (postId: string) => {
    onOpenChange(false);
    router.push(`/posts/${postId}`);
  };

  const handleSelectTag = (tagName: string) => {
    onOpenChange(false);
    router.push(`/tags/${encodeURIComponent(tagName)}`);
  };

  const handleViewAll = () => {
    onOpenChange(false);
    router.push(`/search?q=${encodeURIComponent(query)}`);
  };

  const hasResults = creators.length > 0 || posts.length > 0 || tags.length > 0;
  const showDualColumn = creators.length > 0 && posts.length > 0;

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Search"
      description="Search for creators and content"
    >
      <div data-testid="search-modal">
        <CommandInput
          placeholder="Search creators, posts… or #tag"
          value={query}
          onValueChange={(value) => {
            abortRef.current?.abort();
            setCreators([]);
            setPosts([]);
            setTags([]);
            setError(null);
            setHasSearched(false);
            setIsSearching(value.trim().length >= 2);
            setQuery(value);
          }}
          data-testid="search-input"
          aria-label="Search GetFanSee"
        />
        <CommandList
          className={showDualColumn ? "md:grid md:grid-cols-2 md:max-h-[480px]" : undefined}
        >
          {/* Loading */}
          {isSearching && (
            <div className="flex items-center justify-center py-8 col-span-2">
              <Loader2 className="h-6 w-6 animate-spin text-wine-text" aria-label="Searching…" />
            </div>
          )}

          {error && (
            <div role="alert" className="p-5 col-span-2 text-center">
              <p>{error}</p>
              <button
                className="min-h-11 px-4 underline"
                onClick={() => setRetryKey((value) => value + 1)}
              >
                Retry search
              </button>
            </div>
          )}
          {/* Empty — no results */}
          {!isSearching && hasSearched && !error && query.trim().length >= 2 && !hasResults && (
            <div className="py-12 col-span-2">
              <div className="flex flex-col items-center gap-3">
                <Search className="h-10 w-10 text-text-tertiary" aria-hidden="true" />
                <p className="text-small font-medium text-text-primary">No results found</p>
                <p className="text-tiny text-text-tertiary text-center max-w-sm">
                  No results for &quot;{query}&quot;. Try a different term or browse creators.
                </p>
              </div>
            </div>
          )}

          {/* Initial prompt */}
          {!isSearching && query.length < 2 && (
            <div className="py-12 col-span-2">
              <div className="flex flex-col items-center gap-3">
                <Search className="h-10 w-10 text-text-tertiary" aria-hidden="true" />
                <p className="text-small font-medium text-text-primary">Start searching</p>
                <p className="text-tiny text-text-tertiary text-center max-w-sm">
                  Type at least 2 characters. Use{" "}
                  <kbd className="px-1.5 py-0.5 text-tiny font-semibold bg-surface-raised rounded border border-border-base">
                    #
                  </kbd>{" "}
                  to search tags.
                </p>
              </div>
            </div>
          )}

          {/* Tags */}
          {!isSearching && tags.length > 0 && (
            <CommandGroup heading="Tags" className="col-span-2">
              {tags.slice(0, 8).map((tag) => (
                <CommandItem
                  key={tag.id}
                  value={`tag-${tag.id}`}
                  keywords={[query, tag.name]}
                  onSelect={() => handleSelectTag(tag.name)}
                  className="cursor-pointer hover:bg-brand-primary/5 active:scale-[0.98] transition-all rounded-lg"
                  data-testid="search-result-tag"
                  aria-label={`Search tag #${tag.name}`}
                >
                  <Tag className="h-4 w-4 mr-2 text-text-tertiary" aria-hidden="true" />
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-text-primary">#{tag.name}</p>
                  </div>
                  <Badge
                    variant="secondary"
                    className="text-tiny ml-2 bg-surface-raised text-text-tertiary"
                  >
                    {tag.category}
                  </Badge>
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          {/* Creators — left column on desktop when dual-column */}
          {!isSearching && creators.length > 0 && (
            <CommandGroup heading="Creators">
              {creators.slice(0, 5).map((creator) => (
                <CommandItem
                  key={creator.id}
                  value={`creator-${creator.id}`}
                  keywords={[query, creator.display_name]}
                  onSelect={() => handleSelectCreator(creator.id)}
                  className="cursor-pointer hover:bg-brand-primary/5 active:scale-[0.98] transition-all rounded-lg"
                  data-testid="search-result-creator"
                  aria-label={`View ${creator.display_name}'s profile`}
                >
                  <div className="flex items-center gap-2 w-full">
                    <div className="ring-2 ring-transparent hover:ring-brand-primary/30 transition-all rounded-full">
                      <Avatar className="h-8 w-8">
                        <AvatarImage
                          src={creator.avatar_url || undefined}
                          alt={creator.display_name}
                        />
                        <AvatarFallback className="bg-brand-primary/10 text-wine-text text-tiny">
                          {creator.display_name?.[0]?.toUpperCase() || "C"}
                        </AvatarFallback>
                      </Avatar>
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-medium truncate text-text-primary">
                        {creator.display_name}
                      </p>
                      {creator.bio && (
                        <p className="text-tiny text-text-tertiary truncate">{creator.bio}</p>
                      )}
                    </div>
                    <Badge
                      variant="secondary"
                      className="text-tiny ml-2 shrink-0 bg-surface-raised text-text-tertiary"
                    >
                      <Users className="h-3 w-3 mr-1" aria-hidden="true" />
                      Creator
                    </Badge>
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          {/* Posts — right column on desktop when dual-column */}
          {!isSearching && posts.length > 0 && (
            <CommandGroup heading="Posts">
              {posts.slice(0, 5).map((post) => (
                <CommandItem
                  key={post.id}
                  value={`post-${post.id}`}
                  keywords={[query, post.title || ""]}
                  onSelect={() => handleSelectPost(post.id)}
                  className="cursor-pointer hover:bg-brand-primary/5 active:scale-[0.98] transition-all rounded-lg"
                  aria-label={`View post: ${post.title || post.content.substring(0, 40)}`}
                >
                  <FileText
                    className="h-4 w-4 mr-2 text-text-tertiary shrink-0"
                    aria-hidden="true"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="font-medium truncate text-text-primary">
                      {post.title || post.content.substring(0, 50)}
                    </p>
                    <p className="text-tiny text-text-tertiary truncate">
                      by {post.profiles?.display_name || "Creator"}
                    </p>
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          {/* View all — always shown when query is long enough */}
          {!isSearching && query.length >= 2 && (
            <CommandGroup className={showDualColumn ? "col-span-2" : undefined}>
              <CommandItem
                value="view-all"
                keywords={[query]}
                onSelect={handleViewAll}
                className="cursor-pointer justify-center text-wine-text hover:bg-brand-primary/5 active:scale-[0.98] transition-all rounded-lg"
                aria-label={`View all results for ${query}`}
              >
                <Search className="h-4 w-4 mr-2" aria-hidden="true" />
                See all results for &quot;{query}&quot;
              </CommandItem>
            </CommandGroup>
          )}
        </CommandList>
      </div>
    </CommandDialog>
  );
}
