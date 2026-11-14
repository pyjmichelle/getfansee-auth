import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ update: vi.fn(), eq: vi.fn(), from: vi.fn() }));
vi.mock("@/lib/server/supabase-server", () => ({
  getSupabaseServerClient: vi.fn(() => ({ from: mocks.from })),
}));
import { updateProfile, updateCreatorProfile } from "@/lib/server/profile-server";

describe("profile field persistence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.from.mockReturnValue({ update: mocks.update });
    mocks.update.mockReturnValue({ eq: mocks.eq });
    mocks.eq.mockResolvedValue({ error: null });
  });

  it("persists general explicit null clears to the current user", async () => {
    expect(await updateProfile("self", { display_name: null, bio: null, avatar_url: null })).toBe(
      true
    );
    expect(mocks.update).toHaveBeenCalledWith({ display_name: null, bio: null, avatar_url: null });
    expect(mocks.eq).toHaveBeenCalledWith("id", "self");
  });

  it("persists creator clears and retains omitted columns", async () => {
    expect(await updateCreatorProfile({ userId: "self", bio: null, category: null })).toBe(true);
    expect(mocks.update).toHaveBeenCalledWith({ bio: null, category: null });
    expect(mocks.eq).toHaveBeenCalledWith("id", "self");
  });

  it("normalizes blank values as database null", async () => {
    expect(await updateProfile("self", { display_name: "  ", bio: " ", avatar_url: "" })).toBe(
      true
    );
    expect(mocks.update).toHaveBeenCalledWith({ display_name: null, bio: null, avatar_url: null });
  });

  it("does not write omitted fields", async () => {
    expect(await updateProfile("self", {})).toBe(true);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("returns failure when persistence fails", async () => {
    mocks.eq.mockResolvedValue({ error: { message: "database failed" } });
    expect(await updateProfile("self", { bio: "hello" })).toBe(false);
    expect(await updateCreatorProfile({ userId: "self", bio: "hello" })).toBe(false);
  });
});
