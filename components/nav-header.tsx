"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bell,
  Search,
  Home,
  Heart,
  CreditCard,
  User,
  LayoutDashboard,
  FileText,
  DollarSign,
  Sparkles,
  LogOut,
  Wallet,
  X,
  Users,
} from "@/lib/icons";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { signOut } from "@/lib/auth";
import { WalletBalancePreview } from "@/components/wallet-balance-preview";
import { AccountPanel } from "@/components/account-panel";
import { cn } from "@/lib/utils";
import { DEFAULT_AVATAR_FAN } from "@/lib/image-fallbacks";
import { startRouteTransition } from "@/lib/perf-client";
import { useAuth } from "@/contexts/auth-context";

interface NavHeaderProps {
  theme?: "legacy" | "neutral";
  /**
   * @deprecated Identity (username/role/avatar) now comes straight from
   * `useAuth()` — the root layout injects `initialAuth` server-side, so it is
   * available synchronously on first paint. Passing `user` here used to be
   * the ONLY source of truth, and every page had to re-derive it via its own
   * client-side effect; that copy always lagged one render behind the
   * already-resolved auth context, which is why NavHeader would flash
   * "Sign In" for a frame on ~30 pages even for logged-in users. `user` is
   * kept only to source `creatorStatus`, which isn't part of the shared auth
   * context yet.
   */
  user?: {
    username: string;
    role: "fan" | "creator";
    avatar?: string;
    creatorStatus?: "pending" | "approved";
  };
  beforeNavigate?: () => boolean;
  notificationCount?: number;
}

export function NavHeader({
  user: legacyUserProp,
  beforeNavigate,
  notificationCount = 0,
  theme = "legacy",
}: NavHeaderProps) {
  const auth = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  const user = auth.authenticated
    ? {
        username: auth.profile?.display_name || auth.user?.email?.split("@")[0] || "user",
        role: (auth.profile?.role === "creator" ? "creator" : "fan") as "fan" | "creator",
        avatar: auth.profile?.avatar_url || undefined,
        creatorStatus: legacyUserProp?.creatorStatus,
      }
    : undefined;
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchActive, setSearchActive] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [searchResults, setSearchResults] = useState<
    Array<{ id: string; name: string; username: string; avatar?: string }>
  >([]);
  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchRetryKey, setSearchRetryKey] = useState(0);
  const searchAbortRef = useRef<AbortController | null>(null);
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isCreator = user?.role === "creator";
  const showBecomeCreator = user && !isCreator;

  const handleSignOut = async () => {
    if (beforeNavigate && !beforeNavigate()) return;
    try {
      await signOut();
      if (typeof window !== "undefined") {
        localStorage.removeItem("pending_signup_email");
        localStorage.removeItem("pending_signup_username");
      }
      router.push("/");
    } catch (err) {
      console.error("[NavHeader] signOut error:", err);
    }
  };

  const navItemClass = (active: boolean | undefined) =>
    cn(
      "flex items-center gap-3 w-full h-10 px-3 rounded-[var(--radius-sm)]",
      "text-small font-medium transition-[background-color,color] duration-100",
      active
        ? "bg-[var(--wine)]/10 text-white border-l-2 border-[var(--wine)]"
        : "text-text-secondary hover:bg-white/5 hover:text-white"
    );

  const trackRouteStart = (href: string) => {
    startRouteTransition(href, pathname ?? undefined);
  };

  const warmRoute = (href: string) => {
    router.prefetch(href);
  };

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setSearchActive(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleSearchInput = (value: string) => {
    searchAbortRef.current?.abort();
    setSearchResults([]);
    setSearchError(null);
    setHasSearched(false);
    setIsSearching(value.trim().length >= 2);
    setSearchInput(value);
  };

  useEffect(() => {
    const controller = new AbortController();
    searchAbortRef.current = controller;
    setSearchResults([]);
    setSearchError(null);
    setHasSearched(false);
    if (!searchActive || searchInput.trim().length < 2) {
      setIsSearching(false);
      return () => controller.abort();
    }
    setIsSearching(true);
    searchTimerRef.current = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/search?q=${encodeURIComponent(searchInput.trim())}&type=creators`,
          { signal: controller.signal }
        );
        const data = await res.json();
        if (!res.ok || data?.success !== true || !Array.isArray(data.creators))
          throw new Error("Search unavailable");
        if (!controller.signal.aborted)
          setSearchResults(
            data.creators
              .slice(0, 5)
              .map(
                (c: {
                  id: string;
                  display_name?: string;
                  username?: string;
                  avatar_url?: string;
                }) => ({
                  id: c.id,
                  name: c.display_name || "Creator",
                  username: c.username || "",
                  avatar: c.avatar_url,
                })
              )
          );
        if (!controller.signal.aborted) setHasSearched(true);
      } catch {
        if (!controller.signal.aborted) setSearchError("Search is unavailable. Please try again.");
      } finally {
        if (!controller.signal.aborted) setIsSearching(false);
      }
    }, 300);
    return () => {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
      controller.abort();
    };
  }, [searchInput, searchActive, searchRetryKey]);

  const closeSearch = () => {
    searchAbortRef.current?.abort();
    setSearchActive(false);
    setIsSearching(false);
    setSearchError(null);
    setSearchInput("");
    setSearchResults([]);
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
  };

  useEffect(() => {
    const baseRoutes = ["/home", "/search", "/notifications", "/me", "/me/wallet"];
    baseRoutes.forEach((route) => router.prefetch(route));
    if (isCreator) {
      [
        "/creator/studio",
        "/creator/new-post",
        "/creator/studio/earnings",
        "/creator/studio/subscribers",
        "/creator/studio/post/list",
      ].forEach((route) => router.prefetch(route));
      ["/admin", "/admin/reports", "/admin/content-review", "/admin/creator-verifications"].forEach(
        (route) => router.prefetch(route)
      );
    } else {
      ["/subscriptions", "/purchases", "/creator/upgrade"].forEach((route) =>
        router.prefetch(route)
      );
    }
  }, [isCreator, router]);

  return (
    <header
      className={cn(
        "sticky top-0 w-full glass-nav safe-area-top",
        theme === "neutral" && "neutral-header"
      )}
      style={{ zIndex: "var(--z-nav)" as unknown as number }}
    >
      <div
        className="flex items-center justify-between px-3 md:px-5 max-w-[1280px] mx-auto"
        style={{ height: "var(--nav-height)" }}
      >
        {/* Logo */}
        <Link
          href="/home"
          className="flex items-center gap-2 group shrink-0"
          onMouseEnter={() => warmRoute("/home")}
          onTouchStart={() => warmRoute("/home")}
          onClick={() => trackRouteStart("/home")}
        >
          <div className="w-7 h-7 rounded-[var(--radius-sm)] bg-gradient-to-br from-[var(--wine)] to-[var(--wine)] flex items-center justify-center  group-hover: transition-shadow duration-200">
            <span className="text-white font-bold text-small">G</span>
          </div>
          <span className="font-bold text-[15px] hidden md:inline text-white tracking-tight">
            GetFanSee
          </span>
        </Link>

        {/* Desktop: creators directory link */}
        <Link
          href="/creators"
          className={cn(
            "hidden md:inline-flex items-center ml-5 text-small font-medium transition-colors",
            pathname === "/creators" ? "text-white" : "text-text-muted hover:text-white"
          )}
          onMouseEnter={() => warmRoute("/creators")}
          onClick={() => trackRouteStart("/creators")}
          data-testid="nav-creators-link"
        >
          Creators
        </Link>

        {/* Desktop search bar — inline expandable */}
        <div
          ref={searchContainerRef}
          className={cn(
            "hidden md:flex min-w-0 flex-1 max-w-[420px] mx-6 relative",
            theme === "neutral" && "min-w-0"
          )}
        >
          {searchActive ? (
            <div data-testid="search-modal" className="w-full">
              <div className="w-full relative">
                <Search
                  className="absolute left-3 top-1/2 -translate-y-1/2 size-[14px] text-text-muted pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  ref={searchInputRef}
                  value={searchInput}
                  onChange={(e) => handleSearchInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") closeSearch();
                    if (e.key === "Enter" && searchInput.trim()) {
                      if (beforeNavigate && !beforeNavigate()) return;
                      router.push(`/search?q=${encodeURIComponent(searchInput)}`);
                      closeSearch();
                    }
                  }}
                  placeholder="Search creators, tags..."
                  className="glass-input w-full h-8 pl-9 pr-8 text-small text-white placeholder:text-text-muted focus:outline-none"
                  autoFocus
                  aria-label="Search creators"
                  data-testid="search-input"
                />
                <button
                  onClick={closeSearch}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-text-muted hover:text-white transition-colors"
                  aria-label="Close search"
                >
                  <X className="size-[13px]" />
                </button>
              </div>
              {/* data-testid matches QA gate selector for search modal */}
              {searchInput.length >= 2 && (
                <div className="neutral-search-results absolute top-full left-0 right-0 mt-1.5 rounded-xl border border-white/8 bg-[#14141e]/96 backdrop-blur-xl shadow-2xl z-[var(--z-dropdown)] overflow-hidden">
                  {isSearching && (
                    <p className="px-4 py-3 text-small text-text-muted">Searching…</p>
                  )}
                  {!isSearching && hasSearched && !searchError && searchResults.length === 0 && (
                    <p className="px-4 py-3 text-small text-text-muted">No creators found</p>
                  )}
                  {searchError && (
                    <div role="alert" className="px-4 py-3">
                      <p>{searchError}</p>
                      <button
                        className="min-h-11 underline"
                        onClick={() => setSearchRetryKey((value) => value + 1)}
                      >
                        Retry search
                      </button>
                    </div>
                  )}
                  {!isSearching &&
                    !searchError &&
                    searchResults.map((result) => (
                      <Link
                        key={result.id}
                        href={`/creator/${result.id}`}
                        className="flex items-center gap-3 px-4 py-2.5 hover:bg-white/8 transition-colors"
                        onClick={closeSearch}
                      >
                        <Avatar className="size-7 shrink-0">
                          <AvatarImage src={result.avatar} />
                          <AvatarFallback className="text-[10px] bg-[var(--wine)]/20 text-wine-text">
                            {result.name[0]}
                          </AvatarFallback>
                        </Avatar>
                        <div>
                          <p className="text-small text-white font-medium">{result.name}</p>
                          {result.username && (
                            <p className="text-tiny text-text-muted">@{result.username}</p>
                          )}
                        </div>
                      </Link>
                    ))}
                  <Link
                    href={`/search?q=${encodeURIComponent(searchInput)}`}
                    className="flex items-center gap-2 px-4 py-2.5 border-t border-white/6 text-tiny text-wine-text hover:bg-white/5 transition-colors"
                    onClick={closeSearch}
                  >
                    <Search className="size-[12px]" />
                    See all results for &ldquo;{searchInput}&rdquo;
                  </Link>
                </div>
              )}
            </div>
          ) : (
            <button
              onClick={() => setSearchActive(true)}
              className={cn(
                "w-full flex items-center gap-2 h-8 px-3",
                "glass-input rounded-[var(--radius-sm)]",
                "text-small text-white/30",
                "hover:border-white/15 hover:text-white/50 transition-[border-color,color] duration-150"
              )}
              aria-label="Search creators, tags..."
              data-testid="search-button"
              onMouseEnter={() => warmRoute("/search")}
            >
              <Search className="size-[14px] shrink-0" aria-hidden="true" />
              <span className="min-w-0 truncate text-left">Search creators, tags...</span>
            </button>
          )}
        </div>

        {/* Right actions */}
        <div className="flex items-center gap-1.5">
          {/* Mobile search */}
          <Button
            variant="ghost"
            size="icon"
            className="md:hidden size-9"
            asChild
            aria-label="Search"
            data-testid="search-button-mobile"
          >
            <Link
              href="/search"
              onMouseEnter={() => warmRoute("/search")}
              onTouchStart={() => warmRoute("/search")}
              onClick={() => trackRouteStart("/search")}
            >
              <Search className="size-[18px]" />
            </Link>
          </Button>

          {/* Become Creator CTA */}
          {showBecomeCreator && (
            <Button asChild variant="violet" size="sm" className="hidden min-h-11 md:flex gap-1.5">
              <Link
                href="/creator/upgrade"
                onMouseEnter={() => warmRoute("/creator/upgrade")}
                onTouchStart={() => warmRoute("/creator/upgrade")}
                onClick={() => trackRouteStart("/creator/upgrade")}
              >
                <Sparkles className="size-[13px]" />
                Creator access
              </Link>
            </Button>
          )}

          {user ? (
            <>
              {/* Notifications */}
              <Button
                variant="ghost"
                size="icon"
                className="relative size-9"
                asChild
                aria-label={`Notifications${notificationCount > 0 ? `, ${notificationCount} unread` : ""}`}
              >
                <Link
                  href="/notifications"
                  onMouseEnter={() => warmRoute("/notifications")}
                  onTouchStart={() => warmRoute("/notifications")}
                  onClick={() => trackRouteStart("/notifications")}
                >
                  <Bell className="size-[18px]" aria-hidden="true" />
                  {notificationCount > 0 && (
                    <Badge
                      variant="purple"
                      className="neutral-unread-badge absolute -top-0.5 -right-0.5 h-[18px] min-w-[18px] flex items-center justify-center p-0 text-[10px] rounded-full bg-[var(--wine)] text-white border-none"
                    >
                      {notificationCount > 9 ? "9+" : notificationCount}
                    </Badge>
                  )}
                </Link>
              </Button>

              {/* PC端：AccountPanel DropdownMenu */}
              <AccountPanel
                theme={theme}
                user={user}
                onSignOut={handleSignOut}
                className="hidden md:flex"
              />

              {/* 移动端：Sheet 侧滑菜单 */}
              <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
                <SheetTrigger asChild>
                  <button
                    className="flex md:hidden items-center gap-1.5 px-1 py-1 rounded-[var(--radius-sm)] hover:bg-white/8 transition-colors duration-100"
                    aria-label="Open menu"
                  >
                    <Avatar className="size-7">
                      <AvatarImage src={user.avatar || DEFAULT_AVATAR_FAN} />
                      <AvatarFallback>{(user.username?.[0] || "U").toUpperCase()}</AvatarFallback>
                    </Avatar>
                  </button>
                </SheetTrigger>

                <SheetContent
                  side="right"
                  className={cn(
                    "w-[85vw] max-w-[320px] overflow-y-auto",
                    theme === "neutral" && "gfs-v6 gfs-neutral"
                  )}
                >
                  {/* User info */}
                  <div className="px-4 py-4">
                    <div className="flex items-center gap-3 mb-4">
                      <Avatar className="size-12 ring-1 ring-white/10">
                        <AvatarImage src={user.avatar || DEFAULT_AVATAR_FAN} alt={user.username} />
                        <AvatarFallback className="text-[16px] font-semibold">
                          {(user.username?.[0] || "U").toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      <div className="flex-1 min-w-0">
                        <p className="font-semibold text-small text-white truncate">
                          {user.username}
                        </p>
                        <div className="flex items-center gap-1.5 mt-1">
                          <Badge variant={isCreator ? "purple" : "default"} className="text-[10px]">
                            {isCreator ? "Creator" : "Fan"}
                          </Badge>
                          {isCreator && user.creatorStatus === "pending" && (
                            <Badge variant="warning" className="text-[10px]">
                              Pending
                            </Badge>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Wallet */}
                    <div className="mb-3">
                      <WalletBalancePreview theme={theme} />
                    </div>
                    <Separator />
                  </div>

                  <nav className="flex flex-col px-4 pb-4 gap-0.5">
                    <p className="text-tiny font-semibold text-text-muted uppercase tracking-wider mb-1.5 mt-1">
                      Discover
                    </p>
                    <Link
                      href="/home"
                      className={navItemClass(pathname === "/home")}
                      onMouseEnter={() => warmRoute("/home")}
                      onTouchStart={() => warmRoute("/home")}
                      onClick={() => {
                        trackRouteStart("/home");
                        setMobileMenuOpen(false);
                      }}
                    >
                      <Home className="size-[16px]" />
                      Feed
                    </Link>
                    <Link
                      href="/creators"
                      className={navItemClass(pathname === "/creators")}
                      onMouseEnter={() => warmRoute("/creators")}
                      onTouchStart={() => warmRoute("/creators")}
                      onClick={() => {
                        trackRouteStart("/creators");
                        setMobileMenuOpen(false);
                      }}
                    >
                      <Users className="size-[16px]" />
                      Creators
                    </Link>

                    {!isCreator && (
                      <>
                        <Separator className="my-2" />
                        <p className="text-tiny font-semibold text-text-muted uppercase tracking-wider mb-1.5">
                          Your Content
                        </p>
                        <Link
                          href="/subscriptions"
                          className={navItemClass(pathname === "/subscriptions")}
                          onMouseEnter={() => warmRoute("/subscriptions")}
                          onTouchStart={() => warmRoute("/subscriptions")}
                          onClick={() => {
                            trackRouteStart("/subscriptions");
                            setMobileMenuOpen(false);
                          }}
                        >
                          <Heart className="size-[16px]" />
                          Subscriptions
                        </Link>
                        <Link
                          href="/purchases"
                          className={navItemClass(pathname === "/purchases")}
                          onMouseEnter={() => warmRoute("/purchases")}
                          onTouchStart={() => warmRoute("/purchases")}
                          onClick={() => {
                            trackRouteStart("/purchases");
                            setMobileMenuOpen(false);
                          }}
                        >
                          <CreditCard className="size-[16px]" />
                          Purchases
                        </Link>
                      </>
                    )}

                    {isCreator && (
                      <>
                        <Separator className="my-2" />
                        <p className="text-tiny font-semibold text-text-muted uppercase tracking-wider mb-1.5">
                          Creator Studio
                        </p>
                        <Link
                          href="/creator/studio"
                          className={navItemClass(pathname === "/creator/studio")}
                          onMouseEnter={() => warmRoute("/creator/studio")}
                          onTouchStart={() => warmRoute("/creator/studio")}
                          onClick={() => {
                            trackRouteStart("/creator/studio");
                            setMobileMenuOpen(false);
                          }}
                        >
                          <LayoutDashboard className="size-[16px]" />
                          Dashboard
                        </Link>
                        <Link
                          href="/creator/new-post"
                          className={navItemClass(pathname?.startsWith("/creator/new-post"))}
                          onMouseEnter={() => warmRoute("/creator/new-post")}
                          onTouchStart={() => warmRoute("/creator/new-post")}
                          onClick={() => {
                            trackRouteStart("/creator/new-post");
                            setMobileMenuOpen(false);
                          }}
                        >
                          <FileText className="size-[16px]" />
                          New Post
                        </Link>
                        <Link
                          href="/creator/studio/earnings"
                          className={navItemClass(pathname === "/creator/studio/earnings")}
                          onMouseEnter={() => warmRoute("/creator/studio/earnings")}
                          onTouchStart={() => warmRoute("/creator/studio/earnings")}
                          onClick={() => {
                            trackRouteStart("/creator/studio/earnings");
                            setMobileMenuOpen(false);
                          }}
                        >
                          <DollarSign className="size-[16px]" />
                          Earnings
                        </Link>
                      </>
                    )}

                    <Separator className="my-2" />
                    <p className="text-tiny font-semibold text-text-muted uppercase tracking-wider mb-1.5">
                      Account
                    </p>
                    <Link
                      href="/me"
                      className={navItemClass(pathname === "/me")}
                      onMouseEnter={() => warmRoute("/me")}
                      onTouchStart={() => warmRoute("/me")}
                      onClick={() => {
                        trackRouteStart("/me");
                        setMobileMenuOpen(false);
                      }}
                    >
                      <User className="size-[16px]" />
                      Profile
                    </Link>
                    <Link
                      href="/me/wallet"
                      className={navItemClass(pathname === "/me/wallet")}
                      onMouseEnter={() => warmRoute("/me/wallet")}
                      onTouchStart={() => warmRoute("/me/wallet")}
                      onClick={() => {
                        trackRouteStart("/me/wallet");
                        setMobileMenuOpen(false);
                      }}
                    >
                      <Wallet className="size-[16px]" />
                      Wallet
                    </Link>

                    {showBecomeCreator && (
                      <>
                        <Separator className="my-2" />
                        <Link
                          href="/creator/upgrade"
                          className="neutral-creation-link flex items-center gap-2 w-full h-9 px-3 rounded-[var(--radius-sm)] bg-gradient-to-r from-[var(--wine)] to-[var(--wine)] text-white text-small font-medium  hover:brightness-110 transition-[filter] duration-150"
                          onMouseEnter={() => warmRoute("/creator/upgrade")}
                          onTouchStart={() => warmRoute("/creator/upgrade")}
                          onClick={() => {
                            trackRouteStart("/creator/upgrade");
                            setMobileMenuOpen(false);
                          }}
                        >
                          <Sparkles className="size-[14px]" />
                          Creator access
                        </Link>
                      </>
                    )}

                    <Separator className="my-2" />
                    <button
                      className="flex items-center gap-3 w-full h-10 px-3 rounded-[var(--radius-sm)] text-small font-medium text-red-400 hover:bg-red-500/10 transition-colors duration-100"
                      onClick={async () => {
                        setMobileMenuOpen(false);
                        await handleSignOut();
                      }}
                      aria-label="Sign out"
                    >
                      <LogOut className="size-[16px]" />
                      Sign Out
                    </button>
                  </nav>
                </SheetContent>
              </Sheet>
            </>
          ) : (
            <div className="flex items-center gap-1.5">
              <Button asChild variant="ghost" size="sm">
                <Link href="/auth">Sign In</Link>
              </Button>
              <Button asChild variant="violet" size="sm">
                <Link href="/auth?tab=signup">Join</Link>
              </Button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
