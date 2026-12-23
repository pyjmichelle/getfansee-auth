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
    .select("id, role, is_banned, ban_until")
    .eq("id", user.id)
    .maybeSingle();
  if (error || data?.id !== user.id) return fail(503, "Unable to verify account.");
  if (data.role !== "creator") return fail(403, "Creator account required.");
  if (
    typeof data.is_banned !== "boolean" ||
    (data.ban_until !== null && !Number.isFinite(Date.parse(data.ban_until)))
  )
    return fail(503, "Unable to verify account.");
  if (data.is_banned || (data.ban_until && Date.parse(data.ban_until) > Date.now()))
    return fail(403, "Creator account required.");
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
        "enabled, unit_label, unit_emoji, preset_amounts_cents, thank_you_message, goal_enabled, goal_title, goal_target_cents, goal_started_at, show_supporters, updated_at"
      )
      .eq("creator_id", user.id)
      .maybeSingle();

    if (error) return fail(503, "Unable to load tip settings.");
    return NextResponse.json(
      {
        success: true,
        settings: data ?? DEFAULT_TIP_SETTINGS,
        isDefault: !data,
        version: data?.updated_at ?? "new",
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

    // An absent row and an existing version are different write preconditions.
    const version = request.headers.get("X-Settings-Version");
    if (!version) return fail(428, "Reload settings before saving.");
    if (
      version !== "new" &&
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(version)
    )
      return fail(400, "Invalid version.");
    const previous = version === "new" ? 0 : Date.parse(version);
    if (!Number.isFinite(previous)) return fail(400, "Invalid version.");
    const updated_at = new Date(Math.max(Date.now(), previous + 1)).toISOString();
    const table = admin.from("creator_tip_settings");
    const write =
      version === "new"
        ? table.insert({ creator_id: user.id, ...value, updated_at })
        : table
            .update({ ...value, updated_at })
            .eq("creator_id", user.id)
            .eq("updated_at", version);
    const { data, error } = await write
      .select(
        "enabled, unit_label, unit_emoji, preset_amounts_cents, thank_you_message, goal_enabled, goal_title, goal_target_cents, goal_started_at, show_supporters, updated_at"
      )
      .maybeSingle();
    if (error?.code === "23505" || (!error && !data && version !== "new"))
      return fail(409, "Settings changed. Reload before saving.");

    if (error || !data) return fail(503, "Failed to save settings");
    return NextResponse.json({ success: true, settings: data, version: data.updated_at, warning });
  } catch {
    return fail(503, "Failed to save settings");
  }
}
