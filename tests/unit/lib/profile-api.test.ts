import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  updateProfile: vi.fn(),
  updateCreatorProfile: vi.fn(),
}));
vi.mock("@/lib/auth-server", () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock("@/lib/profile-server", () => ({
  updateProfile: mocks.updateProfile,
  updateCreatorProfile: mocks.updateCreatorProfile,
}));
import { PUT as general } from "@/app/api/profile/general/route";
import { PUT as creator } from "@/app/api/profile/update/route";

function request(body: string, expectedOwner?: string) {
  return new NextRequest("http://localhost/api/profile", {
    method: "PUT",
    body,
    headers: {
      "Content-Type": "application/json",
      ...(expectedOwner !== undefined ? { "X-Expected-User-Id": expectedOwner } : {}),
    },
  });
}

describe.each([
  ["general", general],
  ["creator", creator],
] as const)("%s profile API", (_name, put) => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCurrentUser.mockResolvedValue({ id: "current-user" });
    mocks.updateProfile.mockResolvedValue(true);
    mocks.updateCreatorProfile.mockResolvedValue(true);
  });

  it("rejects stale owner before either profile writer runs", async () => {
    expect((await put(request('{"bio":"old account"}', "other"))).status).toBe(409);
    expect(mocks.updateCreatorProfile).not.toHaveBeenCalled();
    expect(mocks.updateProfile).not.toHaveBeenCalled();
  });
  it("requires authentication before processing body", async () => {
    mocks.getCurrentUser.mockResolvedValue(null);
    expect((await put(request("invalid"))).status).toBe(401);
    expect(mocks.updateProfile).not.toHaveBeenCalled();
    expect(mocks.updateCreatorProfile).not.toHaveBeenCalled();
  });

  it.each(["invalid", "null", "[]", '{"bio":false}', '{"avatar_url":"javascript:alert(1)"}'])(
    "rejects invalid request %s without persistence",
    async (body) => {
      expect((await put(request(body))).status).toBe(400);
      expect(mocks.updateProfile).not.toHaveBeenCalled();
      expect(mocks.updateCreatorProfile).not.toHaveBeenCalled();
    }
  );

  it("clears nullable fields, uses authenticated id and strips privileged fields", async () => {
    const response = await put(
      request(
        JSON.stringify({
          display_name: null,
          bio: null,
          avatar_url: null,
          id: "victim",
          userId: "victim",
          role: "admin",
          age_verified: true,
          category: "music",
        })
      )
    );
    expect(response.status).toBe(200);
    if (_name === "general") {
      expect(mocks.updateProfile).toHaveBeenCalledWith("current-user", {
        display_name: null,
        bio: null,
        avatar_url: null,
      });
    } else {
      expect(mocks.updateCreatorProfile).toHaveBeenCalledWith({
        userId: "current-user",
        display_name: null,
        bio: null,
        avatar_url: null,
        category: "music",
      });
    }
  });

  it("propagates persistence failure", async () => {
    mocks.updateProfile.mockResolvedValue(false);
    mocks.updateCreatorProfile.mockResolvedValue(false);
    expect((await put(request('{"bio":"hello"}'))).status).toBe(500);
  });

  it("does not expose internal exception details", async () => {
    mocks.getCurrentUser.mockRejectedValue(new Error("private-database-details"));
    const response = await put(request("{}"));
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("private-database-details");
  });
});

describe("general profile owner precondition", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCurrentUser.mockResolvedValue({ id: "current-user" });
    mocks.updateProfile.mockResolvedValue(true);
  });

  it.each(["previous-user", ""])(
    "rejects conflicting owner %s before persistence",
    async (owner) => {
      const response = await general(request('{"bio":"old account"}', owner));
      expect(response.status).toBe(409);
      expect(mocks.updateProfile).not.toHaveBeenCalled();
    }
  );

  it("accepts matching owner but still writes with authenticated identity", async () => {
    const response = await general(request('{"bio":"hello","userId":"victim"}', "current-user"));
    expect(response.status).toBe(200);
    expect(mocks.updateProfile).toHaveBeenCalledWith("current-user", { bio: "hello" });
  });

  it("preserves clients without the precondition header", async () => {
    expect((await general(request('{"bio":"hello"}'))).status).toBe(200);
    expect(mocks.updateProfile).toHaveBeenCalledWith("current-user", { bio: "hello" });
  });
});
