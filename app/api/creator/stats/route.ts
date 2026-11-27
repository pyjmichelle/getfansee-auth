import { NextRequest, NextResponse } from "next/server";
import { requireMediaViewer } from "@/lib/media-server";
import { HttpError, jsonError } from "@/lib/http-errors";
import {
  getCreatorStats,
  getCreatorChartData,
  getRecentPosts,
  type CreatorStats,
  type ChartDataPoint,
} from "@/lib/creator-stats";
type RecentPost = Awaited<ReturnType<typeof getRecentPosts>>[number];

export async function GET(request: NextRequest) {
  try {
    const { user } = await requireMediaViewer(request, true);

    const { searchParams } = new URL(request.url);
    const timeRange = (searchParams.get("timeRange") || "30d") as "7d" | "30d" | "90d";
    const includeChart = searchParams.get("includeChart") === "true";
    const includePosts = searchParams.get("includePosts") === "true";

    // 获取统计数据
    const stats = await getCreatorStats(user.id, timeRange);

    interface StatsResponse {
      success: boolean;
      stats: CreatorStats;
      chartData?: ChartDataPoint[];
      recentPosts?: RecentPost[];
    }
    const response: StatsResponse = { success: true, stats };

    // 可选：包含图表数据
    if (includeChart) {
      const chartData = await getCreatorChartData(user.id, timeRange);
      response.chartData = chartData;
    }

    // 可选：包含最近的帖子
    if (includePosts) {
      const recentPosts = await getRecentPosts(user.id, 3);
      response.recentPosts = recentPosts;
    }

    return NextResponse.json(response, {
      headers: { "Cache-Control": "private, no-store", Vary: "Cookie" },
    });
  } catch (err: unknown) {
    console.error("[api/creator/stats] Exception:", err);
    const response = jsonError(
      err instanceof HttpError
        ? err
        : new HttpError(503, "STATS_UNAVAILABLE", "Statistics temporarily unavailable")
    );
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("Vary", "Cookie");
    return response;
  }
}
