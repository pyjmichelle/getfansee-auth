import "server-only";

import { cache } from "react";
import { KYC_STATUS } from "@/lib/kyc/kyc-status";
import type { GeneralProfileFields, CreatorProfileFields } from "@/lib/profile-fields";
import { getSupabaseServerClient } from "./supabase-server";

/**
 * Profile 管理函数（服务端）
 * 处理 creator onboarding 和 profile 更新
 */

export async function setRoleCreator(userId: string): Promise<boolean> {
  try {
    // Load privileged dependencies only for this server-side role transition.
    // Ordinary profile field reads/writes retain their existing SSR client.
    const { getCurrentUser } = await import("./auth-server");
    const user = await getCurrentUser();
    if (!user?.id || user.id !== userId) return false;

    const { getSupabaseAdminClient } = await import("@/lib/supabase-admin");
    const supabase = getSupabaseAdminClient();
    const { data: verification, error: verificationError } = await supabase
      .from("creator_verifications")
      .select("status")
      .eq("user_id", user.id)
      .maybeSingle();
    if (verificationError || verification?.status !== KYC_STATUS.APPROVED) return false;

    const { data, error } = await supabase
      .from("profiles")
      .update({ role: "creator" })
      .eq("id", user.id)
      .select("id")
      .maybeSingle();

    if (error) {
      console.error("[profile-server] setRoleCreator error:", error);
      return false;
    }

    return data?.id === user.id;
  } catch (err) {
    console.error("[profile-server] setRoleCreator exception:", err);
    return false;
  }
}

export async function updateCreatorProfile(
  params: CreatorProfileFields & { userId: string }
): Promise<boolean> {
  try {
    const supabase = await getSupabaseServerClient();
    const updateData: {
      display_name?: string | null;
      bio?: string | null;
      avatar_url?: string | null;
      category?: string | null;
    } = {};

    if (params.display_name !== undefined) {
      updateData.display_name = params.display_name?.trim() || null;
    }
    if (params.bio !== undefined) {
      updateData.bio = params.bio?.trim() || null;
    }
    if (params.avatar_url !== undefined) {
      updateData.avatar_url = params.avatar_url?.trim() || null;
    }
    if (params.category !== undefined) {
      updateData.category = params.category?.trim() || null;
    }

    if (Object.keys(updateData).length === 0) {
      console.warn("[profile-server] updateCreatorProfile: no fields to update");
      return true;
    }

    const { data, error } = await supabase
      .from("profiles")
      .update(updateData)
      .eq("id", params.userId)
      .select("id")
      .single();

    if (error) {
      console.error("[profile-server] updateCreatorProfile error:", error);
      return false;
    }

    return data?.id === params.userId;
  } catch (err) {
    console.error("[profile-server] updateCreatorProfile exception:", err);
    return false;
  }
}

// React.cache() dedupes by argument (userId) within a single request — the
// root layout and a page both calling getProfile(user.id) previously ran two
// identical `profiles` selects per request (see 2026-07-26 audit).
async function getProfileUncached(userId: string) {
  try {
    const supabase = await getSupabaseServerClient();
    let { data, error } = await supabase
      .from("profiles")
      .select(
        "id, role, display_name, bio, avatar_url, email, age_verified, blocked_countries, is_banned"
      )
      .eq("id", userId)
      .single();

    if (
      error &&
      (error.message?.includes("blocked_countries") || error.message?.includes("is_banned"))
    ) {
      const { data: fallbackData, error: fallbackError } = await supabase
        .from("profiles")
        .select("id, role, display_name, bio, avatar_url, email, age_verified")
        .eq("id", userId)
        .single();

      if (fallbackError) {
        console.error("[profile-server] getProfile error:", fallbackError);
        return null;
      }

      return {
        ...fallbackData,
        blocked_countries: null,
        is_banned: false,
      };
    }

    if (error) {
      console.error("[profile-server] getProfile error:", error);
      return null;
    }

    return data;
  } catch (err) {
    console.error("[profile-server] getProfile exception:", err);
    return null;
  }
}

export const getProfile = cache(getProfileUncached);

export async function updateProfile(
  userId: string,
  updates: GeneralProfileFields
): Promise<boolean> {
  try {
    const supabase = await getSupabaseServerClient();
    const updateData: {
      display_name?: string | null;
      bio?: string | null;
      avatar_url?: string | null;
    } = {};

    if (updates.display_name !== undefined) {
      updateData.display_name = updates.display_name?.trim() || null;
    }
    if (updates.bio !== undefined) {
      updateData.bio = updates.bio?.trim() || null;
    }
    if (updates.avatar_url !== undefined) {
      updateData.avatar_url = updates.avatar_url || null;
    }

    if (Object.keys(updateData).length === 0) {
      console.warn("[profile-server] updateProfile: no fields to update");
      return true;
    }

    const { data, error } = await supabase
      .from("profiles")
      .update(updateData)
      .eq("id", userId)
      .select("id")
      .single();

    if (error) {
      console.error("[profile-server] updateProfile error:", error);
      return false;
    }

    return data?.id === userId;
  } catch (err) {
    console.error("[profile-server] updateProfile exception:", err);
    return false;
  }
}

export async function updatePassword(
  userId: string,
  oldPassword: string,
  newPassword: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = await getSupabaseServerClient();

    if (newPassword.length < 8) {
      console.error("[profile-server] updatePassword: password too short");
      return { success: false, error: "Password must be at least 8 characters" };
    }

    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user?.email) {
      console.error("[profile-server] updatePassword: failed to get user", userError);
      return { success: false, error: "Unable to verify user identity" };
    }

    const { error: verifyError } = await supabase.auth.signInWithPassword({
      email: user.email,
      password: oldPassword,
    });

    if (verifyError) {
      console.error("[profile-server] updatePassword: old password verification failed");
      return { success: false, error: "Current password is incorrect" };
    }

    const { error: updateError } = await supabase.auth.updateUser({
      password: newPassword,
    });

    if (updateError) {
      console.error("[profile-server] updatePassword error:", updateError);
      return { success: false, error: "Failed to update password" };
    }

    return { success: true };
  } catch (err) {
    console.error("[profile-server] updatePassword exception:", err);
    return { success: false, error: "An unexpected error occurred" };
  }
}
