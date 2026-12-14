import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth-server";
import { getSupabaseServerClient } from "@/lib/supabase-server";
import { parseStoredKycStatus } from "@/lib/kyc/kyc-status";

function reply(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function unavailable() {
  return reply(503, { error: "CREATOR_STATUS_UNAVAILABLE" });
}

// Legacy endpoint. Identity verification alone cannot authorize a role transition.
export async function POST(request: Request) {
  try {
    const user = await getCurrentUser();
    if (!user?.id) return reply(401, { error: "Unauthorized" });
    const expected = request.headers.get("X-Expected-User-Id");
    if (expected !== null && expected !== user.id) return reply(409, { error: "ACCOUNT_CHANGED" });

    const supabase = await getSupabaseServerClient();
    const { data: profile, error } = await supabase
      .from("profiles")
      .select("id, role")
      .eq("id", user.id)
      .maybeSingle();
    if (error || profile?.id !== user.id) return unavailable();
    if (profile.role === "creator") return reply(200, { success: true, alreadyCreator: true });
    if (profile.role !== "fan") return reply(403, { error: "CREATOR_ROLE_INELIGIBLE" });

    const { data: verification, error: verificationError } = await supabase
      .from("creator_verifications")
      .select("status")
      .eq("user_id", user.id)
      .maybeSingle();
    if (verificationError) return unavailable();
    const status = verification ? parseStoredKycStatus(verification.status) : "not_started";
    if (status !== "approved") {
      return reply(403, { error: "KYC_REQUIRED", kycStatus: status });
    }
    return reply(409, {
      error: "CREATOR_APPROVAL_UNAVAILABLE",
      message: "New Creator approvals are currently unavailable.",
    });
  } catch {
    return unavailable();
  }
}
