import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth-server";
import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { DEFAULT_TIP_SETTINGS, validateTipSettingsInput, looksLikeQuidProQuo } from "@/lib/tips";

function fail(status: number, error: string) {
  return NextResponse.json(
    { success: false, error },
    { status, headers: { "Cache-Control": "private, no-store" } }
  );
}

async function authorize(request: Request) {
  const user = await getCurrentUser();
  if (!user?.id) return fail(401, "Unauthorized");
  const expected = request.headers.get("X-Expected-User-Id");
  if (expected !== null && expected !== user.id)
    return fail(409, "Account changed. Reload settings.");
  const admin = getSupabaseAdminClient();
  const { data, error } = await admin
    .from("profiles")
    .select("id, role")
    .eq("id", user.id)
    .maybeSingle();
  if (error || data?.id !== user.id) return fail(503, "Unable to verify account.");
  if (data.role !== "creator") return fail(403, "Creator account required.");
  return { admin, user };
}

/**
 * GET /api/creator/tip-settings
 * Returns the authenticated creator's own tip settings (defaults if none saved yet).
 */
export async function GET(request: Request) {
  try {
    const access = await authorize(request);
    if (access instanceof NextResponse) return access;
    const { admin, user } = access;
    const { data, error } = await admin
      .from("creator_tip_settings")
      .select(
        "enabled, unit_label, unit_emoji, preset_amounts_cents, thank_you_message, goal_enabled, goal_title, goal_target_cents, goal_started_at, show_supporters"
      )
      .eq("creator_id", user.id)
      .maybeSingle();

    if (error) return fail(503, "Unable to load tip settings.");
    return NextResponse.json(
      {
        success: true,
        settings: data ?? DEFAULT_TIP_SETTINGS,
        isDefault: !data,
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch {
    return fail(503, "Unable to load tip settings.");
  }
}

/**
 * PUT /api/creator/tip-settings
 * Upserts the authenticated creator's tip settings.
 */
export async function PUT(request: NextRequest) {
  try {
    const access = await authorize(request);
    if (access instanceof NextResponse) return access;
    const { admin, user } = access;
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, error: "Invalid JSON body" }, { status: 400 });
    }

    const result = validateTipSettingsInput(body);
    if (!result.ok) {
      return NextResponse.json({ success: false, error: result.error }, { status: 400 });
    }
    const value = result.value;
    if (
      Object.keys(value).length === 0 ||
      (value.goal_target_cents != null && !Number.isSafeInteger(value.goal_target_cents))
    )
      return fail(400, "Invalid settings.");

    // Soft compliance guardrail: warn (do not block) on quid-pro-quo phrasing.
    const warning = looksLikeQuidProQuo(value.thank_you_message)
      ? "Your thank-you note may imply something is owed in exchange for a tip. Tips must remain voluntary gratuities."
      : null;

    const { data, error } = await admin
      .from("creator_tip_settings")
      .upsert(
        {
          creator_id: user.id,
          ...value,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "creator_id" }
      )
      .select(
        "enabled, unit_label, unit_emoji, preset_amounts_cents, thank_you_message, goal_enabled, goal_title, goal_target_cents, goal_started_at, show_supporters"
      )
      .single();

    if (error || !data) return fail(503, "Failed to save settings");
    return NextResponse.json({ success: true, settings: data, warning });
  } catch {
    return fail(503, "Failed to save settings");
  }
}
