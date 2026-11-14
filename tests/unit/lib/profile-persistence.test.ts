import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  eq: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  single: vi.fn(),
}));
vi.mock("@/lib/server/supabase-server", () => ({
  getSupabaseServerClient: vi.fn(() => ({ from: mocks.from })),
}));
import { updateProfile, updateCreatorProfile } from "@/lib/server/profile-server";

describe("profile field persistence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.from.mockReturnValue({ update: mocks.update });
    mocks.update.mockReturnValue({ eq: mocks.eq });
    mocks.eq.mockReturnValue({ select: mocks.select });
    mocks.select.mockReturnValue({ single: mocks.single });
    mocks.single.mockResolvedValue({ data: { id: "self" }, error: null });
  });

  it("persists general explicit null clears to the requested user", async () => {
    expect(await updateProfile("self", { display_name: null, bio: null, avatar_url: null })).toBe(
      true
    );
    expect(mocks.update).toHaveBeenCalledWith({ display_name: null, bio: null, avatar_url: null });
    expect(mocks.eq).toHaveBeenCalledWith("id", "self");
    expect(mocks.select).toHaveBeenCalledWith("id");
    expect(mocks.single).toHaveBeenCalledOnce();
  });

  it("persists creator clears and retains omitted columns", async () => {
    expect(await updateCreatorProfile({ userId: "self", bio: null, category: null })).toBe(true);
    expect(mocks.update).toHaveBeenCalledWith({ bio: null, category: null });
    expect(mocks.eq).toHaveBeenCalledWith("id", "self");
    expect(mocks.select).toHaveBeenCalledWith("id");
    expect(mocks.single).toHaveBeenCalledOnce();
  });

  it("normalizes blank values as database null", async () => {
    expect(await updateProfile("self", { display_name: "  ", bio: " ", avatar_url: "" })).toBe(
      true
    );
    expect(mocks.update).toHaveBeenCalledWith({ display_name: null, bio: null, avatar_url: null });
  });

  it("does not write omitted fields", async () => {
    expect(await updateProfile("self", {})).toBe(true);
    expect(await updateCreatorProfile({ userId: "self" })).toBe(true);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it.each([
    ["database failure", { data: null, error: { message: "database failed" } }],
    ["RLS or missing row rejected by single", { data: null, error: { code: "PGRST116" } }],
    ["no returned row despite no error", { data: null, error: null }],
    ["unexpected row", { data: { id: "another-user" }, error: null }],
  ])("returns failure for %s", async (_description, response) => {
    mocks.single.mockResolvedValue(response);
    expect(await updateProfile("self", { bio: "hello" })).toBe(false);
    expect(await updateCreatorProfile({ userId: "self", bio: "hello" })).toBe(false);
    expect(mocks.eq).toHaveBeenNthCalledWith(1, "id", "self");
    expect(mocks.eq).toHaveBeenNthCalledWith(2, "id", "self");
  });

  it("returns failure when the database request throws", async () => {
    mocks.single.mockRejectedValue(new Error("connection lost"));
    expect(await updateProfile("self", { bio: "hello" })).toBe(false);
    expect(await updateCreatorProfile({ userId: "self", bio: "hello" })).toBe(false);
  });
});
