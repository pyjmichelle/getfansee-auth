import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/authz";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { HttpError, jsonError } from "@/lib/http-errors";
import { parseReportResolution } from "@/lib/report-resolution";

function privateResponse(response: NextResponse) {
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Vary", "Cookie");
  return response;
}

const unavailable = () =>
  new HttpError(503, "REPORTS_UNAVAILABLE", "Reports are temporarily unavailable");

/**
 * GET /api/admin/reports
 * 获取待处理的举报列表（仅限 admin）
 */
export async function GET(_request: NextRequest) {
  try {
    await requireAdmin();

    const supabase = getSupabaseAdminClient();
    const { data, error } = await supabase
      .from("reports")
      .select(
        `
        id,
        reporter_id,
        reported_type,
        reported_id,
        reason,
        description,
        status,
        created_at,
        profiles!reports_reporter_id_fkey (
          display_name,
          avatar_url
        )
      `
      )
      .eq("status", "pending")
      .order("created_at", { ascending: false });

    if (error || !Array.isArray(data)) {
      console.error("[api/admin/reports] GET error:", error);
      throw unavailable();
    }

    type ReportRow = {
      id: string;
      reporter_id: string;
      reported_type: "post" | "user" | "comment";
      reported_id: string;
      reason: string;
      description: string | null;
      status: string;
      created_at: string;
      profiles?: { display_name?: string; avatar_url?: string } | null;
    };

    const reports = ((data as ReportRow[]) || []).map((r) => ({
      id: r.id,
      reporter_id: r.reporter_id,
      reported_type: r.reported_type,
      reported_id: r.reported_id,
      reason: r.reason,
      description: r.description,
      status: r.status,
      created_at: r.created_at,
      reporter: r.profiles
        ? { display_name: r.profiles.display_name, avatar_url: r.profiles.avatar_url }
        : undefined,
    }));

    return privateResponse(NextResponse.json({ reports }));
  } catch (error) {
    return privateResponse(jsonError(error instanceof HttpError ? error : unavailable()));
  }
}

/**
 * PATCH /api/admin/reports
 * 处理举报：delete | ban | no_violation（仅限 admin）
 *
 * Body: { reportId: string, action: "delete" | "ban" | "no_violation", notes?: string }
 */
export async function PATCH(request: NextRequest) {
  try {
    const { user } = await requireAdmin();

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new HttpError(400, "INVALID_REPORT_RESOLUTION", "Invalid JSON body");
    }
    const input = parseReportResolution(body);
    if (!input) throw new HttpError(400, "INVALID_REPORT_RESOLUTION", "Invalid report resolution");
    const { data, error } = await getSupabaseAdminClient().rpc("resolve_report_atomic", {
      p_actor_id: user.id,
      p_report_id: input.reportId,
      p_action: input.action,
      p_notes: input.notes ?? null,
    });
    if (error) throw unavailable();
    switch (data) {
      case "ok":
        break;
      case "invalid":
        throw new HttpError(
          400,
          "INVALID_REPORT_RESOLUTION",
          "Unsupported report action or target"
        );
      case "forbidden":
        throw new HttpError(403, "FORBIDDEN_ADMIN", "Admin access required");
      case "not_found":
        throw new HttpError(404, "REPORT_NOT_FOUND", "Report or target not found");
      case "conflict":
        throw new HttpError(
          409,
          "REPORT_ALREADY_RESOLVED",
          "Report already has a different resolution"
        );
      default:
        throw unavailable();
    }

    return privateResponse(NextResponse.json({ success: true }));
  } catch (error) {
    return privateResponse(jsonError(error instanceof HttpError ? error : unavailable()));
  }
}
