"use client";

import { useState, useEffect } from "react";
import { PageShell } from "@/components/page-shell";
import { CreatorAvatarLink } from "@/components/creator-avatar-link";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/empty-state";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCountUp } from "@/hooks/use-count-up";
import { Coins } from "@/lib/icons";
import { useAuth } from "@/contexts/auth-context";
import { useSkeletonMetric } from "@/hooks/use-skeleton-metric";

type Purchase = {
  id: string;
  post_id: string;
  paid_amount_cents: number;
  created_at: string;
  post?: {
    id: string;
    title?: string;
    creator_id: string;
    creator?: {
      id: string;
      display_name: string;
      avatar_url?: string | null;
    };
  } | null;
};

export default function PurchasesPage() {
  const router = useRouter();
  const auth = useAuth();
  const owner = auth.authenticated ? auth.user?.id : undefined;
  useEffect(() => {
    if (!owner) router.replace("/auth");
  }, [owner, router]);
  if (!owner) return null;
  return <PurchaseHistory key={owner} owner={owner} />;
}

function PurchaseHistory({ owner }: { owner: string }) {
  const auth = useAuth();
  const currentUser = {
    username: auth.profile?.display_name || auth.user?.email?.split("@")[0] || "user",
    role: (auth.profile?.role || "fan") as "fan" | "creator",
    avatar: auth.profile?.avatar_url || undefined,
  };
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  useSkeletonMetric("purchases_page", isLoading);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    let active = true;
    async function load() {
      setIsLoading(true);
      setLoadError(null);
      try {
        const url = cursor ? "/api/purchases?" + new URLSearchParams({ cursor }) : "/api/purchases";
        const response = await fetch(url, {
          cache: "no-store",
          signal: controller.signal,
          headers: { "X-Expected-User-Id": owner },
        });
        if (!response.ok) throw Error();
        const payload = await response.json();
        if (!Array.isArray(payload?.data) || payload.degraded) throw Error();
        if (!active) return;
        const next = payload.nextCursor;
        if (
          next != null &&
          (typeof next !== "string" || !next || next === cursor || !payload.data.length)
        )
          throw Error();
        setNextCursor(next ?? null);
        setPurchases((previous) => {
          const rows = new Map(previous.map((row) => [row.id, row]));
          for (const row of payload.data) rows.set(row.id, row);
          return Array.from(rows.values());
        });
      } catch {
        if (active) setLoadError("Could not load your purchases. Please try again.");
      } finally {
        clearTimeout(timer);
        if (active) setIsLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [owner, cursor, reloadKey]);

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  };

  const totalSpent = purchases.reduce((sum, purchase) => sum + purchase.paid_amount_cents, 0);
  const totalSpentUsd = totalSpent / 100;
  const animatedPurchaseCount = useCountUp(purchases.length, { duration: 900, decimals: 0 });
  const animatedSpent = useCountUp(totalSpentUsd, { duration: 900, decimals: 2 });

  if (isLoading && !purchases.length) {
    return (
      <PageShell user={currentUser} notificationCount={0} maxWidth="4xl">
        <div className="py-8 space-y-4">
          <div className="bento-grid animate-pulse">
            <div className="bento-2x1 rounded-2xl h-40 bg-white/5" />
            <div className="rounded-2xl h-24 bg-white/5" />
            <div className="rounded-2xl h-24 bg-white/5" />
          </div>
          {[1, 2, 3].map((i) => (
            <div key={i} className="rounded-2xl h-28 bg-white/5 animate-pulse" />
          ))}
        </div>
      </PageShell>
    );
  }

  if (loadError && !purchases.length) {
    return (
      <PageShell user={currentUser} notificationCount={0} maxWidth="4xl">
        <div className="py-16 flex flex-col items-center text-center gap-4">
          <p className="text-text-secondary max-w-sm">{loadError}</p>
          <Button variant="violet" onClick={() => setReloadKey((k) => k + 1)}>
            Try again
          </Button>
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell user={currentUser} notificationCount={0} maxWidth="5xl">
      <div className="py-8">
        {/* Hero Banner */}
        <div className="card-block bg-gradient-subtle p-6 md:p-8 mb-6">
          <h1 className="text-2xl md:text-3xl font-bold text-text-primary mb-2">Your Purchases</h1>
          <p className="text-text-tertiary text-small md:text-body-lg">
            Showing{" "}
            <span className="font-bold text-wine-text">{animatedPurchaseCount.toFixed(0)}</span>{" "}
            purchase records.
          </p>
        </div>

        {/* PC: Two-column | Mobile: Single-column */}
        <div className="flex flex-col lg:flex-row gap-6">
          {/* Main Column */}
          <div className="flex-1 min-w-0">
            {purchases.length === 0 ? (
              <div className="card-block p-8">
                <EmptyState
                  data-testid="purchases-list"
                  icon={<Coins className="size-6 text-white/40" />}
                  title="No purchases yet"
                  description="Unlock premium content from your favorite creators"
                  action={{ label: "Browse Content", href: "/home" }}
                />
              </div>
            ) : (
              <div className="space-y-4" data-testid="purchases-list">
                {purchases.map((purchase, index) => (
                  <div
                    key={purchase.id}
                    className="card-block p-4 md:p-6 animate-profile-reveal"
                    data-testid="purchase-item"
                    data-purchase-id={purchase.id}
                    style={{ animationDelay: `${Math.min(index, 5) * 80}ms` }}
                  >
                    <div className="flex items-start gap-3 mb-3">
                      <div className="flex items-center gap-3 flex-1">
                        {purchase.post && (
                          <CreatorAvatarLink
                            id={purchase.post.creator_id}
                            name={purchase.post?.creator?.display_name}
                            avatarUrl={purchase.post?.creator?.avatar_url}
                            size="sm"
                            subtitle="Creator"
                          />
                        )}
                      </div>
                      <div className="text-right">
                        <p className="text-lg font-bold text-brand-accent">
                          ${(purchase.paid_amount_cents / 100).toFixed(2)}
                        </p>
                        <p className="text-tiny text-text-quaternary">
                          {formatDate(purchase.created_at)}
                        </p>
                      </div>
                    </div>

                    {purchase.post?.title && (
                      <h3 className="font-semibold text-text-primary mb-1 line-clamp-1">
                        {purchase.post.title}
                      </h3>
                    )}
                    {purchase.post ? (
                      <Button asChild variant="outline" size="sm" className="rounded-xl">
                        <Link href={`/posts/${purchase.post_id}`}>View Content</Link>
                      </Button>
                    ) : (
                      <p className="text-text-secondary text-small">
                        Content currently unavailable
                      </p>
                    )}
                  </div>
                ))}
                {loadError && <p role="alert">{loadError}</p>}
                {nextCursor && (
                  <Button
                    variant="outline"
                    disabled={isLoading}
                    onClick={() => {
                      if (loadError) setReloadKey((k) => k + 1);
                      else setCursor(nextCursor);
                    }}
                  >
                    {isLoading ? "Loading…" : loadError ? "Try again" : "Load older purchases"}
                  </Button>
                )}
              </div>
            )}
          </div>

          {/* Sidebar Stats (PC only) */}
          <aside className="w-full lg:w-64 lg:shrink-0">
            <div className="sticky top-24 space-y-4">
              <div className="card-block p-5">
                <h2 className="text-small font-semibold text-text-primary mb-4">Summary</h2>
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-small text-text-tertiary">Purchases shown</span>
                    <span className="font-bold text-text-primary">
                      {animatedPurchaseCount.toFixed(0)}
                    </span>
                  </div>
                  <div className="h-px bg-border-base" />
                  <div className="flex items-center justify-between">
                    <span className="text-small text-text-tertiary">Amount shown</span>
                    <span className="font-bold text-text-primary">${animatedSpent.toFixed(2)}</span>
                  </div>
                </div>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </PageShell>
  );
}
