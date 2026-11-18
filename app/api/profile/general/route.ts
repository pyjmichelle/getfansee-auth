import { NextRequest, NextResponse } from "next/server";
import { updateProfile } from "@/lib/profile-server";
import { getCurrentUser } from "@/lib/auth-server";

import { generalProfileSchema } from "@/lib/profile-fields";

/**
 * PUT /api/profile/general
 * 更新当前用户的通用 profile 信息
 */
export async function PUT(request: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // A concurrency precondition, never an authorization identity. Always write as user.id.
    const expectedOwner = request.headers.get("X-Expected-User-Id");
    if (expectedOwner !== null && expectedOwner !== user.id) {
      return NextResponse.json({ error: "Profile owner changed" }, { status: 409 });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const parsed = generalProfileSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid profile fields", fields: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const success = await updateProfile(user.id, parsed.data);

    if (!success) {
      return NextResponse.json({ error: "Failed to update profile" }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    console.error("[api] profile general update error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
