"use client";

/**
 * Reports 数据访问层
 * 举报系统
 */

import { getSupabaseBrowserClient } from "./supabase-browser";
import { getCurrentUser } from "./auth";

const supabase = getSupabaseBrowserClient();

export type ReportType = "post" | "user" | "comment";

export interface ReportData {
  reported_type: ReportType;
  reported_id: string;
  reason: string;
  description?: string;
}

/**
 * 提交举报
 * @param data 举报数据
 * @returns true 成功，false 失败
 */
export async function submitReport(data: ReportData): Promise<boolean> {
  try {
    const user = await getCurrentUser();
    if (!user) {
      console.error("[reports] submitReport: no user");
      return false;
    }

    const { error } = await supabase.from("reports").insert({
      reporter_id: user.id,
      reported_type: data.reported_type,
      reported_id: data.reported_id,
      reason: data.reason,
      description: data.description || null,
      status: "pending",
    });

    if (error) {
      console.error("[reports] submitReport error:", error);
      return false;
    }

    return true;
  } catch (err) {
    console.error("[reports] submitReport exception:", err);
    return false;
  }
}

/**
 * 获取待处理举报列表（管理员使用）
 * @returns 举报列表
 */
export async function listPendingReports(): Promise<
  Array<{
    id: string;
    reporter_id: string;
    reported_type: ReportType;
    reported_id: string;
    reason: string;
    description: string | null;
    status: string;
    created_at: string;
    reporter?: {
      display_name?: string;
      avatar_url?: string;
    };
  }>
> {
  const response = await fetch("/api/admin/reports", { cache: "no-store" });
  if (!response.ok) throw new Error("Failed to fetch reports");
  const body = await response.json();
  if (!Array.isArray(body.reports)) throw new Error("Invalid reports response");
  return body.reports;
}

/**
 * 处理举报（管理员使用）
 * @param reportId 举报 ID
 * @param action 处理动作：'delete' | 'ban' | 'no_violation'
 * @param notes 处理备注（可选）
 * @returns true 成功，false 失败
 */
export async function resolveReport(
  reportId: string,
  action: "delete" | "ban" | "no_violation",
  notes?: string
): Promise<boolean> {
  try {
    const response = await fetch("/api/admin/reports", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reportId, action, notes }),
    });
    if (response.status !== 200) return false;
    return (await response.json()).success === true;
  } catch {
    return false;
  }
}
