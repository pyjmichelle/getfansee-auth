"use client";

import { useState, useEffect } from "react";
import { DollarSign, Users, Eye, Heart, Plus } from "@/lib/icons";
import { PageShell } from "@/components/page-shell";
import { StudioShell } from "@/components/shells/studio-shell";
import { useRouter } from "next/navigation";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useAuth } from "@/contexts/auth-context";
import { useSkeletonMetric } from "@/hooks/use-skeleton-metric";
import { ErrorState } from "@/components/error-state";
import { MediaAsset } from "@/components/media-display";
import { z } from "zod";
import type { CreatorStats, ChartDataPoint, getRecentPosts } from "@/lib/creator-stats";

const StudioChart = dynamic(
  () => import("@/components/studio-chart").then((mod) => mod.StudioChart),
  {
    loading: () => (
      <p role="status" className="h-[300px] flex items-center justify-center">
        Loading chart…
      </p>
    ),
    ssr: false,
  }
);

const metricSchema = z.object({
  value: z.number().finite(),
  change: z.number().finite().nullable(),
  trend: z.enum(["up", "down"]).nullable(),
});
const dashboardSchema = z.object({
  success: z.literal(true),
  stats: z.object({
    revenue: metricSchema,
    subscribers: metricSchema,
    ppvSales: metricSchema,
    visitors: metricSchema.extend({ metric: z.literal("profile_views") }),
  }),
  chartData: z.array(
    z.object({ date: z.string(), revenue: z.number().finite(), subscribers: z.number().finite() })
  ),
  recentPosts: z.array(
    z
      .object({
        id: z.string(),
        type: z.enum(["free", "subscribers", "ppv"]),
        price: z.number().finite().optional(),
        content: z.string(),
        mediaUrl: z.string(),
        mediaType: z.enum(["image", "video"]).nullable(),
        createdAt: z.string().refine((value) => Number.isFinite(Date.parse(value))),
        likes: z.number().finite(),
        views: z.null(),
        revenue: z.number().finite(),
      })
      .transform((post) => ({ ...post, price: post.price }))
  ),
});
type Dashboard = {
  stats: CreatorStats;
  chartData: ChartDataPoint[];
  recentPosts: Awaited<ReturnType<typeof getRecentPosts>>;
};

export default function CreatorStudioPage() {
  const router = useRouter();
  const auth = useAuth();
  const [timeRange, setTimeRange] = useState<"7d" | "30d" | "90d">("30d");
  const [isLoading, setIsLoading] = useState(true);
  const [retryKey, setRetryKey] = useState(0);
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [statsError, setStatsError] = useState<string | null>(null);
  const profile = auth.profile;
  const user = auth.user;
  const currentUser =
    profile && user
      ? {
          username: profile.display_name || user.email.split("@")[0] || "user",
          role: profile.role === "creator" ? ("creator" as const) : ("fan" as const),
          avatar: profile.avatar_url || undefined,
        }
      : null;
  useSkeletonMetric("creator_studio_page", isLoading);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      setIsLoading(true);
      setStatsError(null);
      setDashboard(null);
      if (!auth.authenticated || !user) {
        router.push("/auth");
        setIsLoading(false);
        return;
      }
      if (profile?.role !== "creator") {
        router.push("/home");
        setIsLoading(false);
        return;
      }
      try {
        const response = await fetch(
          `/api/creator/stats?timeRange=${timeRange}&includeChart=true&includePosts=true`,
          { signal: controller.signal, cache: "no-store" }
        );
        if (!response.ok) throw new Error("Stats unavailable");
        const payload: unknown = await response.json();
        const parsed = dashboardSchema.safeParse(payload);
        if (!parsed.success) throw new Error("Invalid stats response");
        if (!controller.signal.aborted) setDashboard(parsed.data);
      } catch {
        if (!controller.signal.aborted)
          setStatsError("Failed to load studio data. Please try again.");
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    };
    void load();
    return () => controller.abort();
  }, [router, auth.authenticated, user, profile?.role, timeRange, retryKey]);

  const formatUsd = (value: number | null | undefined) =>
    value == null
      ? "—"
      : `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const formatCount = (value: number | null | undefined) =>
    value == null ? "—" : value.toLocaleString("en-US");
  const metrics = dashboard
    ? [
        {
          label: "Net earned (USD)",
          metric: dashboard.stats.revenue,
          icon: DollarSign,
          value: formatUsd(dashboard.stats.revenue.value),
        },
        {
          label: "Active subscriptions started",
          metric: dashboard.stats.subscribers,
          icon: Users,
          value: formatCount(dashboard.stats.subscribers.value),
        },
        {
          label: "Profile views",
          metric: dashboard.stats.visitors,
          icon: Eye,
          value: formatCount(dashboard.stats.visitors.value),
        },
        {
          label: "PPV sales",
          metric: dashboard.stats.ppvSales,
          icon: Heart,
          value: formatCount(dashboard.stats.ppvSales.value),
        },
      ]
    : [];

  return (
    <PageShell user={currentUser} notificationCount={0} maxWidth="6xl">
      <div
        data-testid={isLoading ? undefined : "page-ready"}
        className="pb-24"
        aria-busy={isLoading}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
          <div>
            <h1 className="text-h2 md:text-h1 text-text-primary">Creator Dashboard</h1>
            <p className="text-text-tertiary text-small">Track your performance and net earnings</p>
          </div>
          <Link
            href="/creator/new-post"
            className="min-h-11 px-5 py-2.5 bg-[var(--wine)] text-text-primary rounded-[var(--radius-md)] font-semibold hover:bg-[var(--wine-hover)] transition-colors flex items-center justify-center gap-2 focus-visible:ring-2 focus-visible:ring-[var(--wine)] w-full sm:w-auto"
          >
            <Plus size={18} aria-hidden="true" />
            Create Post
          </Link>
        </div>
        <StudioShell>
          <div className="flex items-center justify-end mb-4">
            <div
              className="inline-flex items-center gap-1 rounded-full bg-surface-raised p-1"
              role="group"
              aria-label="Time range"
            >
              {(["7d", "30d", "90d"] as const).map((range) => (
                <button
                  key={range}
                  type="button"
                  onClick={() => setTimeRange(range)}
                  aria-pressed={timeRange === range}
                  className={`min-h-11 px-3 py-1.5 rounded-full text-tiny font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-[var(--wine)] ${timeRange === range ? "bg-[var(--wine)] text-text-primary" : "text-text-secondary hover:text-text-primary"}`}
                >
                  {range}
                </button>
              ))}
            </div>
          </div>
          {isLoading ? (
            <div className="space-y-6" role="status" aria-label="Loading studio data">
              <p className="text-small text-text-secondary">Loading studio data…</p>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 animate-pulse">
                {[1, 2, 3, 4].map((index) => (
                  <div key={index} className="card-block h-36 bg-surface-raised" />
                ))}
              </div>
            </div>
          ) : statsError ? (
            <ErrorState
              className="[&_button]:min-h-11 [&_button]:min-w-11"
              title="Studio data unavailable"
              message={statsError}
              retry={() => setRetryKey((value) => value + 1)}
            />
          ) : dashboard ? (
            <>
              <div
                className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4"
                data-testid="creator-stats"
              >
                {metrics.map(({ label, metric, icon: Icon, value }) => (
                  <div key={label} className="card-block p-5">
                    <div className="w-10 h-10 bg-[var(--wine-tint)] rounded-lg flex items-center justify-center mb-3">
                      <Icon size={20} className="text-wine-text" aria-hidden="true" />
                    </div>
                    <div className="text-2xl md:text-3xl font-bold mb-1 text-text-primary">
                      {value}
                    </div>
                    <div className="text-small text-text-tertiary">{label}</div>
                    <div className="text-tiny mt-2 text-text-secondary">
                      {metric.change == null || (metric.change !== 0 && metric.trend == null)
                        ? "—"
                        : `${metric.change === 0 ? "" : metric.trend === "down" ? "−" : "+"}${Math.abs(metric.change)}% vs previous period`}
                    </div>
                  </div>
                ))}
              </div>
              <p className="text-tiny text-text-tertiary mb-8">
                Selected period: last {timeRange.slice(0, -1)} days. Net earned includes pending
                settlement; it is not an available wallet balance. Subscriptions count active
                subscriptions started during this period. Profile views count visits, not unique
                people. Unavailable measurements are shown as —.
              </p>
              <div className="mb-8">
                <h2 className="text-xl font-bold mb-4 text-text-primary">Recent posts</h2>
                {dashboard.recentPosts.length === 0 ? (
                  <p className="card-block p-6 text-small text-text-secondary">No posts yet.</p>
                ) : (
                  <div className="grid md:grid-cols-3 gap-4">
                    {dashboard.recentPosts.map((post) => (
                      <Link
                        href={`/posts/${post.id}`}
                        key={post.id}
                        className="card-block overflow-hidden hover:border-brand-primary/30 transition-colors group focus-visible:ring-2 focus-visible:ring-[var(--wine)]"
                      >
                        <div className="relative aspect-video overflow-hidden bg-surface-raised">
                          {post.mediaUrl && post.mediaType ? (
                            <MediaAsset
                              src={post.mediaUrl}
                              type={post.mediaType}
                              alt="Post media"
                              interactive={false}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <p className="h-full flex items-center justify-center text-small text-text-secondary">
                              No media available.
                            </p>
                          )}
                        </div>
                        <div className="p-4">
                          <h3 className="font-semibold mb-2 line-clamp-2 text-text-primary">
                            {post.content}
                          </h3>
                          <p className="text-tiny text-text-tertiary mb-3">
                            {new Date(post.createdAt).toLocaleDateString("en-US", {
                              month: "short",
                              day: "numeric",
                            })}
                          </p>
                          <div className="flex flex-wrap gap-3 text-small text-text-secondary">
                            <span>Views: {formatCount(post.views)}</span>
                            <span>Likes: {formatCount(post.likes)}</span>
                            <span>Net earned (USD): {formatUsd(post.revenue)}</span>
                          </div>
                        </div>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
              <div className="card-block p-6 mb-8">
                <h2 className="text-xl font-bold mb-4 text-text-primary">Net earnings (USD)</h2>
                {dashboard.chartData.length ? (
                  <StudioChart data={dashboard.chartData} />
                ) : (
                  <p className="text-small text-text-secondary">
                    No chart data available for this period.
                  </p>
                )}
              </div>
            </>
          ) : null}
        </StudioShell>
      </div>
    </PageShell>
  );
}
