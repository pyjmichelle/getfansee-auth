import type { GeneralProfileFields } from "@/lib/profile-fields";

/** Only a successful API acknowledgement means the profile was persisted. */
export async function saveGeneralProfile(
  updates: GeneralProfileFields,
  expectedOwner: string
): Promise<void> {
  let response: Response;
  try {
    response = await fetch("/api/profile/general", {
      method: "PUT",
      headers: { "Content-Type": "application/json", "X-Expected-User-Id": expectedOwner },
      body: JSON.stringify(updates),
    });
  } catch {
    throw new Error("Couldn't save your profile. Check your connection and try again.");
  }

  const result: unknown = await response.json().catch(() => null);
  if (response.status === 409) {
    throw new Error("Your account changed. Reload your profile before saving again.");
  }
  if (response.status === 401) {
    throw new Error("Your session expired. Sign in again before saving your profile.");
  }
  if (
    !response.ok ||
    !result ||
    typeof result !== "object" ||
    !("success" in result) ||
    result.success !== true
  ) {
    if (response.status === 400) {
      throw new Error(
        "Couldn't save your profile. Check your name, bio and avatar, then try again."
      );
    }
    throw new Error("Your profile wasn't saved. Please try again.");
  }
}
