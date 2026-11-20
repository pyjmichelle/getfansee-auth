import { beforeEach, describe, expect, it, vi } from "vitest";
import { getPublicCreatorLabels } from "@/lib/public-profiles";
import type { SupabaseClient } from "@supabase/supabase-js";
const result = { data: [] as Record<string, unknown>[], error: null as unknown };
const builder = {
  select: vi.fn().mockReturnThis(),
  in: vi.fn(async () => result),
};
const from = vi.fn(() => builder);
const client = { from } as unknown as Pick<SupabaseClient, "from">;
describe("public creator labels", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    result.data = [];
    result.error = null;
  });
  it("does not query for an empty request", async () => {
    expect(await getPublicCreatorLabels(client, [])).toEqual(new Map());
    expect(from).not.toHaveBeenCalled();
  });
  it("uses the public projection, deduplicates requested IDs and strips extra fields", async () => {
    result.data = [
      {
        id: "creator",
        display_name: "Public",
        avatar_url: null,
        email: "private",
        age_verified: true,
      },
      { id: "unrequested", display_name: "Other" },
    ];
    expect(await getPublicCreatorLabels(client, ["creator", "creator"])).toEqual(
      new Map([["creator", { id: "creator", display_name: "Public", avatar_url: null }]])
    );
    expect(from).toHaveBeenCalledWith("public_creator_profiles");
    expect(builder.select).toHaveBeenCalledWith("id, display_name, avatar_url");
    expect(builder.in).toHaveBeenCalledWith("id", ["creator"]);
  });
  it("normalizes omitted nullable labels without exposing arbitrary data", async () => {
    result.data = [{ id: "creator" }];
    expect((await getPublicCreatorLabels(client, ["creator"])).get("creator")).toEqual({
      id: "creator",
      display_name: null,
      avatar_url: null,
    });
  });
  it("does not fall back to private rows when the public query fails", async () => {
    result.error = { message: "private database detail" };
    await expect(getPublicCreatorLabels(client, ["creator"])).rejects.toThrow(
      "Creator profiles unavailable"
    );
    expect(from).toHaveBeenCalledTimes(1);
  });
});
