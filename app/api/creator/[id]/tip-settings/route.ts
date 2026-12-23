import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { DEFAULT_TIP_SETTINGS, type CreatorTipSettings, type TipSupporter } from "@/lib/tips";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SUPPORTER_LIMIT = 6;

function formatRelative(iso: string): string | null {
  const diff = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(diff)) return null;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

/**
 * GET /api/creator/[id]/tip-settings
 *
 * Public (fan-facing) read of a creator's tip panel: settings, goal progress,
 * and a recent supporters list (only if the creator opted in).
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!UUID_REGEX.test(id)) {
      return NextResponse.json({ success: false, error: "Invalid creator id" }, { status: 400 });
    }

    const admin = getSupabaseAdminClient();

    const { data: row, error } = await admin
      .from("creator_tip_settings")
      .select(
        "enabled, unit_label, unit_emoji, preset_amounts_cents, thank_you_message, goal_enabled, goal_title, goal_target_cents, goal_started_at, show_supporters"
      )
      .eq("creator_id", id)
      .maybeSingle();

    if (error) throw error;
    // No row → treat as default-enabled with defaults.
    const settings: CreatorTipSettings = row ? (row as CreatorTipSettings) : DEFAULT_TIP_SETTINGS;

    if (!settings.enabled) {
      return NextResponse.json({
        success: true,
        settings: { enabled: false },
        goal: null,
        supporters: [],
      });
    }

    // Goal progress (gross tips since goal started)
    let goal: { title: string | null; target_cents: number; raised_cents: number } | null = null;
    if (settings.goal_enabled && settings.goal_target_cents && settings.goal_target_cents > 0) {
      let goalQuery = admin.from("tips").select("amount_cents").eq("creator_id", id);
      if (settings.goal_started_at) {
        goalQuery = goalQuery.gte("created_at", settings.goal_started_at);
      }
      const { data: goalTips, error: goalError } = await goalQuery;
      if (goalError) throw goalError;
      const raised = (goalTips ?? []).reduce((sum, t) => sum + (t.amount_cents as number), 0);
      goal = {
        title: settings.goal_title,
        target_cents: settings.goal_target_cents,
        raised_cents: raised,
      };
    }

    // Recent supporters (opt-in)
    let supporters: TipSupporter[] = [];
    if (settings.show_supporters) {
      const { data: recentTips, error: supportersError } = await admin
        .from("tips")
        .select("fan_id, created_at")
        .eq("creator_id", id)
        .order("created_at", { ascending: false })
        .limit(SUPPORTER_LIMIT);

      if (supportersError) throw supportersError;
      if (recentTips && recentTips.length > 0) {
        const fanIds = Array.from(new Set(recentTips.map((t) => t.fan_id as string)));
        const { data: profiles, error: profileError } = await admin
          .from("profiles")
          .select("id, display_name, avatar_url")
          .in("id", fanIds);
        if (profileError) throw profileError;
        const profileMap = new Map((profiles ?? []).map((p) => [p.id as string, p]));

        supporters = recentTips.map((t) => {
          const p = profileMap.get(t.fan_id as string);
          return {
            display_name: (p?.display_name as string) || "Supporter",
            avatar_url: (p?.avatar_url as string) || null,
            relative_time: formatRelative(t.created_at),
          };
        });
      }
    }

    return NextResponse.json({ success: true, settings, goal, supporters });
  } catch {
    return NextResponse.json(
      { success: false, error: "Unable to load tip settings." },
      { status: 503 }
    );
  }
}
