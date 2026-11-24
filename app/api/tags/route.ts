import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth-server";
import { createClient } from "@/lib/supabase-server";

/**
 * GET /api/tags?category=content|creator
 * Get all tags
 */
export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const category = searchParams.get("category");

    const supabase = await createClient();
    let query = supabase.from("tags").select("*").order("name");

    if (category === "content" || category === "creator") {
      query = query.eq("category", category);
    }

    const { data: tags, error } = await query;

    if (error) {
      console.error("[api/tags] GET error:", error);
      return NextResponse.json({ success: false, error: "Failed to fetch tags" }, { status: 503 });
    }

    if (!Array.isArray(tags)) {
      return NextResponse.json(
        { success: false, error: "Tags are temporarily unavailable" },
        { status: 503 }
      );
    }
    return NextResponse.json({ success: true, tags });
  } catch (err: unknown) {
    console.error("[api/tags] GET failed");
    return NextResponse.json({ success: false, error: "Internal server error" }, { status: 500 });
  }
}
