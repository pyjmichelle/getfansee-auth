import { NextRequest, NextResponse } from "next/server";
import { updateCreatorProfile } from "@/lib/profile-server";
import { getCurrentUser } from "@/lib/auth-server";

import { creatorProfileSchema } from "@/lib/profile-fields";

/**
 * PUT /api/profile/update
 * 更新当前用户的 creator profile
 */
export async function PUT(request: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const expected = request.headers.get("X-Expected-User-Id");
    if (expected !== null && expected !== user.id)
      return NextResponse.json({ error: "Profile owner changed" }, { status: 409 });
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const parsed = creatorProfileSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid profile fields", fields: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const success = await updateCreatorProfile({ ...parsed.data, userId: user.id });

    if (!success) {
      return NextResponse.json({ error: "Failed to update profile" }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    console.error("[api] profile update error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
