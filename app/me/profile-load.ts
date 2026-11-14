type ProfileRead = { version: number; signal: AbortSignal };

/** Keep late reads from replacing a newer read, edit or write. */
export function createProfileReadGuard() {
  let version = 0;
  let controller: AbortController | null = null;
  let ready = false;

  const invalidate = () => {
    version += 1;
    controller?.abort();
    controller = null;
  };
  const isCurrent = (read: ProfileRead) => read.version === version && !read.signal.aborted;

  return {
    beginRead(): ProfileRead {
      invalidate();
      ready = false;
      controller = new AbortController();
      return { version, signal: controller.signal };
    },
    isCurrent,
    completeRead(read: ProfileRead): boolean {
      if (!isCurrent(read)) return false;
      ready = true;
      return true;
    },
    cancelRead(read: ProfileRead) {
      if (!isCurrent(read)) return;
      invalidate();
      ready = false;
    },
    invalidate,
    canEdit: () => ready,
  };
}

export interface EditableProfile {
  id: string;
  display_name: string | null;
  bio: string | null;
  avatar_url: string | null;
  role: "fan" | "creator" | "admin";
}

/** Missing editable fields are not equivalent to explicitly cleared fields. */
export function parseEditableProfile(value: unknown, userId: string): EditableProfile {
  if (!value || typeof value !== "object") throw new Error("Incomplete profile");
  const profile = value as Record<string, unknown>;
  if (
    profile.id !== userId ||
    !["fan", "creator", "admin"].includes(String(profile.role)) ||
    !["display_name", "bio", "avatar_url"].every(
      (field) => profile[field] === null || typeof profile[field] === "string"
    )
  ) {
    throw new Error("Incomplete profile");
  }
  return {
    id: userId,
    display_name: profile.display_name as string | null,
    bio: profile.bio as string | null,
    avatar_url: profile.avatar_url as string | null,
    role: profile.role as EditableProfile["role"],
  };
}

export async function fetchEditableProfile(
  userId: string,
  guard: ReturnType<typeof createProfileReadGuard>,
  read: ProfileRead
): Promise<EditableProfile | null> {
  const response = await fetch("/api/profile", { signal: read.signal });
  if (!response.ok) throw new Error("Profile request failed");
  const data: unknown = await response.json();
  const profile = parseEditableProfile(
    data && typeof data === "object" && "profile" in data ? data.profile : null,
    userId
  );
  return guard.completeRead(read) ? profile : null;
}
