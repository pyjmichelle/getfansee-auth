"use client";

import { useState, useEffect } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { X } from "@/lib/icons";

interface Tag {
  id: string;
  name: string;
  slug: string;
  category: string;
}

interface TagSelectorProps {
  category: "content" | "creator";
  selectedTags: string[]; // tag IDs
  onChange: (tagIds: string[]) => void;
  maxTags?: number;
}

export function TagSelector({ category, selectedTags, onChange, maxTags = 5 }: TagSelectorProps) {
  const [availableTags, setAvailableTags] = useState<Tag[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const loadTags = async () => {
      try {
        const response = await fetch(`/api/tags?category=${category}`);
        const data = await response.json();

        if (response.ok && data.success && Array.isArray(data.tags)) {
          setAvailableTags(data.tags);
        } else setFailed(true);
      } catch {
        setFailed(true);
      } finally {
        setIsLoading(false);
      }
    };

    loadTags();
  }, [category]);

  const toggleTag = (tagId: string) => {
    if (selectedTags.includes(tagId)) {
      // 移除标签
      onChange(selectedTags.filter((id) => id !== tagId));
    } else {
      // 添加标签（检查最大数量）
      if (selectedTags.length < maxTags) {
        onChange([...selectedTags, tagId]);
      }
    }
  };

  const getTagName = (tagId: string) => {
    return availableTags.find((tag) => tag.id === tagId)?.name || tagId;
  };

  const query = search.trim().toLowerCase();
  const matches = availableTags.filter(
    (tag) =>
      !selectedTags.includes(tag.id) &&
      [tag.name, tag.slug].some((value) => value?.toLowerCase().includes(query))
  );

  if (isLoading) {
    return <p className="text-small text-text-tertiary">Loading tags...</p>;
  }

  return (
    <div className="space-y-3">
      {/* Selected Tags */}
      {selectedTags.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {selectedTags.map((tagId) => (
            <Badge key={tagId} variant="secondary" className="px-3 py-1">
              {getTagName(tagId)}
              <button
                type="button"
                onClick={() => toggleTag(tagId)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    toggleTag(tagId);
                  }
                }}
                className="ml-2 hover:text-error active:scale-[0.98] transition-all min-h-[20px] min-w-[20px] focus-visible:outline-2 focus-visible:outline-brand-primary cursor-pointer"
                aria-label={`Remove tag ${getTagName(tagId)}`}
              >
                <X className="w-3 h-3" aria-hidden="true" />
              </button>
            </Badge>
          ))}
        </div>
      )}

      {failed ? (
        <p role="status">Tags could not be loaded. Existing selections are preserved.</p>
      ) : (
        selectedTags.length < maxTags && (
          <>
            <Input
              type="search"
              placeholder="Search available tags"
              aria-label="Search available tags"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                if (matches.length === 1 && query) {
                  toggleTag(matches[0].id);
                  setSearch("");
                }
              }}
            />
            {!matches.length && <p role="status">No matching tags available.</p>}
          </>
        )
      )}
      {/* Available Tags */}
      <div className="flex flex-wrap gap-2">
        {matches.map((tag) => (
          <Button
            key={tag.id}
            type="button"
            variant="outline"
            size="sm"
            onClick={() => toggleTag(tag.id)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                if (selectedTags.length < maxTags) {
                  toggleTag(tag.id);
                }
              }
            }}
            disabled={selectedTags.length >= maxTags}
            className="h-8 min-h-[32px] cursor-pointer hover:bg-brand-primary/10 hover:text-wine-text hover:border-brand-primary/30 active:scale-[0.98] transition-all focus-visible:ring-2 focus-visible:ring-brand-primary disabled:opacity-50 disabled:cursor-not-allowed"
            aria-label={`Add tag ${tag.name}`}
            aria-disabled={selectedTags.length >= maxTags}
          >
            {tag.name}
          </Button>
        ))}
      </div>

      {selectedTags.length >= maxTags && (
        <p className="text-tiny text-text-tertiary">Maximum {maxTags} tags selected</p>
      )}
    </div>
  );
}
