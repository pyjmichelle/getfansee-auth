/**
 * Creator 统计数据服务
 * 从数据库获取真实的订阅、销售和收益数据
 *
 * Server-only owner boundary. Monetary amounts use stored, unreversed net order cents.
 */

import "server-only";
import { getSupabaseAdminClient } from "./supabase-admin";
import { requireMediaViewer } from "./media-server";
import { getPostsMedia } from "./post-media";
import { HttpError } from "./http-errors";

function integerCents(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw unavailable();
  return value;
}
const roundedChange = (value: number | null) =>
  value === null ? null : Math.round(value * 10) / 10;
const unavailable = () =>
  new HttpError(503, "STATS_UNAVAILABLE", "Statistics temporarily unavailable");
async function requireStatsOwner(creatorId: string) {
  const auth = await requireMediaViewer(undefined, true);
  if (auth.user.id !== creatorId) throw new HttpError(403, "FORBIDDEN_OWNER", "Access denied");
  return auth;
}

export interface CreatorStats {
  revenue: {
    value: number; // 美元
    change: number | null; // 百分比
    trend: "up" | "down" | null;
  };
  subscribers: {
    value: number;
    change: number | null;
    trend: "up" | "down" | null;
  };
  ppvSales: {
    value: number;
    change: number | null;
    trend: "up" | "down" | null;
  };
  visitors: {
    metric: "profile_views";
    value: number;
    change: number | null;
    trend: "up" | "down" | null;
  };
}

export interface ChartDataPoint {
  date: string;
  revenue: number;
  subscribers: number;
}

/**
 * 获取 Creator 统计数据
 * P0 安全修复：验证调用者身份，确保只能查询自己的数据
 */
export async function getCreatorStats(
  creatorId: string,
  timeRange: "7d" | "30d" | "90d" = "30d"
): Promise<CreatorStats> {
  await requireStatsOwner(creatorId);
  const supabase = getSupabaseAdminClient();

  // 计算时间范围
  const now = new Date();
  const daysMap = { "7d": 7, "30d": 30, "90d": 90 };
  const days = daysMap[timeRange] ?? 30;
  const startDate = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const previousStartDate = new Date(startDate.getTime() - days * 24 * 60 * 60 * 1000);

  // Unreversed net earned; includes unsettled orders and excludes funded balances.
  const { data: currentRevenue, error: currentRevenueError } = await supabase
    .from("consumption_orders")
    .select("creator_net_cents")
    .is("reversed_at", null)
    .eq("creator_id", creatorId)
    .gte("created_at", startDate.toISOString());
  if (currentRevenueError) throw unavailable();

  const { data: previousRevenue, error: previousRevenueError } = await supabase
    .from("consumption_orders")
    .select("creator_net_cents")
    .is("reversed_at", null)
    .eq("creator_id", creatorId)
    .gte("created_at", previousStartDate.toISOString())
    .lt("created_at", startDate.toISOString());
  if (previousRevenueError) throw unavailable();

  type RevenueRow = { creator_net_cents: number };
  const currentRevenueTotal =
    currentRevenue?.reduce(
      (sum: number, t: RevenueRow) => integerCents(sum + integerCents(t.creator_net_cents)),
      0
    ) || 0;
  const previousRevenueTotal =
    previousRevenue?.reduce(
      (sum: number, t: RevenueRow) => integerCents(sum + integerCents(t.creator_net_cents)),
      0
    ) || 0;

  const revenueChange =
    previousRevenueTotal > 0
      ? ((currentRevenueTotal - previousRevenueTotal) / previousRevenueTotal) * 100
      : currentRevenueTotal > 0
        ? null
        : 0;

  // 2. 计算订阅者数量 (从 subscriptions 表)
  const { data: currentSubs, error: currentSubsError } = await supabase
    .from("subscriptions")
    .select("id")
    .eq("creator_id", creatorId)
    .eq("status", "active")
    .gte("created_at", startDate.toISOString());
  if (currentSubsError) throw unavailable();

  const { data: previousSubs, error: previousSubsError } = await supabase
    .from("subscriptions")
    .select("id")
    .eq("creator_id", creatorId)
    .eq("status", "active")
    .gte("created_at", previousStartDate.toISOString())
    .lt("created_at", startDate.toISOString());
  if (previousSubsError) throw unavailable();

  const currentSubsCount = currentSubs?.length || 0;
  const previousSubsCount = previousSubs?.length || 0;

  const subsChange =
    previousSubsCount > 0
      ? ((currentSubsCount - previousSubsCount) / previousSubsCount) * 100
      : currentSubsCount > 0
        ? null
        : 0;

  // 3. 计算 PPV 销售数量 (从 purchases 表)
  const { data: currentPurchases, error: currentPurchasesError } = await supabase
    .from("purchases")
    .select("id, posts!inner(creator_id)")
    .eq("posts.creator_id", creatorId)
    .gte("created_at", startDate.toISOString());
  if (currentPurchasesError) throw unavailable();

  const { data: previousPurchases, error: previousPurchasesError } = await supabase
    .from("purchases")
    .select("id, posts!inner(creator_id)")
    .eq("posts.creator_id", creatorId)
    .gte("created_at", previousStartDate.toISOString())
    .lt("created_at", startDate.toISOString());
  if (previousPurchasesError) throw unavailable();

  const currentPurchasesCount = currentPurchases?.length || 0;
  const previousPurchasesCount = previousPurchases?.length || 0;

  const ppvChange =
    previousPurchasesCount > 0
      ? ((currentPurchasesCount - previousPurchasesCount) / previousPurchasesCount) * 100
      : currentPurchasesCount > 0
        ? null
        : 0;

  // This is profile view events, not unique visitors.
  const { data: viewRows, error: viewsError } = await supabase
    .from("creator_daily_stats")
    .select("day, profile_views")
    .eq("creator_id", creatorId)
    .gte("day", previousStartDate.toISOString().slice(0, 10));
  if (viewsError) throw unavailable();
  let visitorsValue = 0;
  let previousViews = 0;
  for (const row of viewRows ?? []) {
    const count = integerCents(row.profile_views ?? 0);
    if (row.day >= startDate.toISOString().slice(0, 10)) visitorsValue += count;
    else previousViews += count;
  }
  const visitorsChange =
    previousViews > 0
      ? ((visitorsValue - previousViews) / previousViews) * 100
      : visitorsValue > 0
        ? null
        : 0;

  return {
    revenue: {
      value: currentRevenueTotal / 100, // 转换为美元
      change: roundedChange(revenueChange),
      trend: revenueChange === null ? null : revenueChange >= 0 ? "up" : "down",
    },
    subscribers: {
      value: currentSubsCount,
      change: roundedChange(subsChange),
      trend: subsChange === null ? null : subsChange >= 0 ? "up" : "down",
    },
    ppvSales: {
      value: currentPurchasesCount,
      change: roundedChange(ppvChange),
      trend: ppvChange === null ? null : ppvChange >= 0 ? "up" : "down",
    },
    visitors: {
      metric: "profile_views",
      value: visitorsValue,
      change: roundedChange(visitorsChange),
      trend: visitorsChange === null ? null : visitorsChange >= 0 ? "up" : "down",
    },
  };
}

/**
 * 获取图表数据
 * P0 安全修复：验证调用者身份
 */
export async function getCreatorChartData(
  creatorId: string,
  timeRange: "7d" | "30d" | "90d" = "30d"
): Promise<ChartDataPoint[]> {
  await requireStatsOwner(creatorId);
  const supabase = getSupabaseAdminClient();

  const daysMap = { "7d": 7, "30d": 30, "90d": 90 };
  const days = daysMap[timeRange] ?? 30;
  const now = new Date();
  const startDate = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

  // Same net-earned order source as the summary.
  const { data: transactions, error: transactionsError } = await supabase
    .from("consumption_orders")
    .select("creator_net_cents, created_at")
    .is("reversed_at", null)
    .eq("creator_id", creatorId)
    .gte("created_at", startDate.toISOString())
    .order("created_at", { ascending: true });
  if (transactionsError) throw unavailable();

  // 获取每日新增订阅数据
  const { data: subscriptions, error: subscriptionsError } = await supabase
    .from("subscriptions")
    .select("created_at")
    .eq("creator_id", creatorId)
    .gte("created_at", startDate.toISOString())
    .order("created_at", { ascending: true });
  if (subscriptionsError) throw unavailable();

  // 按日期分组
  const dataByDate = new Map<string, { revenue: number; subscribers: number }>();

  // 初始化所有日期
  for (let i = 0; i < days; i++) {
    const date = new Date(startDate.getTime() + i * 24 * 60 * 60 * 1000);
    const dateKey = date.toISOString().split("T")[0];
    dataByDate.set(dateKey, { revenue: 0, subscribers: 0 });
  }

  // 累计收益
  type TransactionRow = { creator_net_cents: number; created_at: string };
  transactions?.forEach((t: TransactionRow) => {
    const dateKey = t.created_at.split("T")[0];
    const existing = dataByDate.get(dateKey) || { revenue: 0, subscribers: 0 };
    existing.revenue = integerCents(existing.revenue + integerCents(t.creator_net_cents));
    dataByDate.set(dateKey, existing);
  });

  // 累计订阅者
  subscriptions?.forEach((s: { created_at: string }) => {
    const dateKey = s.created_at.split("T")[0];
    const existing = dataByDate.get(dateKey) || { revenue: 0, subscribers: 0 };
    existing.subscribers += 1;
    dataByDate.set(dateKey, existing);
  });

  // 转换为数组并格式化日期
  const chartData: ChartDataPoint[] = [];
  let cumulativeSubscribers = 0;

  dataByDate.forEach((value, dateKey) => {
    cumulativeSubscribers += value.subscribers;
    chartData.push({
      date: new Date(dateKey).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
      }),
      revenue: value.revenue / 100,
      subscribers: cumulativeSubscribers,
    });
  });

  return chartData;
}

/**
 * 获取最近的帖子列表 (用于 Studio 首页)
 * P0 安全修复：验证调用者身份
 */
export async function getRecentPosts(creatorId: string, limit: number = 3) {
  const { profile } = await requireStatsOwner(creatorId);
  const supabase = getSupabaseAdminClient();

  const { data: posts, error } = await supabase
    .from("posts")
    .select("id, title, content, visibility, price_cents, created_at, likes_count")
    .eq("creator_id", creatorId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(Math.max(1, Math.min(100, Math.trunc(limit) || 3)));

  if (error) throw unavailable();
  const media = await getPostsMedia((posts ?? []).map((post) => post.id));

  // 计算每个帖子的统计数据
  type PostRow = {
    id: string;
    title: string | null;
    content: string;
    visibility: string;
    price_cents: number | null;
    created_at: string;
    likes_count?: number;
  };
  const postsWithStats = await Promise.all(
    posts.map(async (post: PostRow) => {
      // Stored like count.
      const likes = post.likes_count ?? 0;

      // No per-post view tracking exists; unknown is explicit.
      const views = null;

      // 获取收益 (仅 PPV)
      let revenue = 0;
      if (post.visibility === "ppv" && post.price_cents !== null && post.price_cents > 0) {
        const { data: purchases, error: purchasesError } = await supabase
          .from("purchases")
          .select("id")
          .eq("post_id", post.id);
        if (purchasesError) throw unavailable();
        if (purchases?.length) {
          const { data: earnings, error: earningsError } = await supabase
            .from("consumption_orders")
            .select("creator_net_cents")
            .eq("creator_id", creatorId)
            .eq("kind", "ppv")
            .is("reversed_at", null)
            .in(
              "reference_id",
              purchases.map((purchase) => purchase.id)
            );
          if (earningsError) throw unavailable();
          revenue =
            (earnings ?? []).reduce(
              (sum, row) => integerCents(sum + integerCents(row.creator_net_cents)),
              0
            ) / 100;
        }
      }

      return {
        id: post.id,
        type: post.visibility as "free" | "subscribers" | "ppv",
        price:
          post.visibility === "ppv" && post.price_cents !== null
            ? integerCents(post.price_cents) / 100
            : undefined,
        content:
          post.title ||
          (post.visibility === "free" || profile.age_verified
            ? post.content.substring(0, 50) + "..."
            : ""),
        mediaUrl:
          post.visibility === "free" || profile.age_verified
            ? media.get(post.id)?.[0]?.media_url || ""
            : "",
        mediaType:
          post.visibility === "free" || profile.age_verified
            ? (media.get(post.id)?.[0]?.media_type ?? null)
            : null,
        createdAt: post.created_at,
        likes,
        views,
        revenue,
      };
    })
  );

  return postsWithStats;
}
