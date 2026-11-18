import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveGeneralProfile } from "@/app/me/profile-save";

describe("profile save acknowledgement", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("accepts only confirmed persistence and sends nullable fields unchanged", async () => {
    fetchMock.mockResolvedValue(Response.json({ success: true }));
    await expect(
      saveGeneralProfile({ bio: null, avatar_url: null }, "owner-a")
    ).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith("/api/profile/general", {
      method: "PUT",
      headers: { "Content-Type": "application/json", "X-Expected-User-Id": "owner-a" },
      body: JSON.stringify({ bio: null, avatar_url: null }),
    });
  });

  it.each([
    ["server error", 500, { success: false }],
    ["HTTP failure with success-shaped body", 500, { success: true }],
    ["rejected persistence", 200, { success: false }],
    ["missing acknowledgement", 200, {}],
    ["invalid acknowledgement type", 200, { success: "true" }],
    ["null response", 200, null],
  ])("does not report success for %s", async (_name, status, body) => {
    fetchMock.mockResolvedValue(Response.json(body, { status }));
    await expect(
      saveGeneralProfile({ avatar_url: "https://example.com/avatar.png" }, "owner-a")
    ).rejects.toThrow("Your profile wasn't saved. Please try again.");
  });

  it("provides a sign-in action after session expiration", async () => {
    fetchMock.mockResolvedValue(Response.json({ error: "Unauthorized" }, { status: 401 }));
    await expect(saveGeneralProfile({ bio: "hello" }, "owner-a")).rejects.toThrow("Sign in again");
  });

  it("reports an owner precondition conflict", async () => {
    fetchMock.mockResolvedValue(Response.json({ error: "Profile owner changed" }, { status: 409 }));
    await expect(saveGeneralProfile({ bio: "hello" }, "owner-a")).rejects.toThrow(
      "account changed"
    );
  });

  it("provides a correction action for invalid fields", async () => {
    fetchMock.mockResolvedValue(
      Response.json({ error: "Invalid profile fields" }, { status: 400 })
    );
    await expect(saveGeneralProfile({ bio: "hello" }, "owner-a")).rejects.toThrow(
      "Check your name, bio and avatar"
    );
  });

  it("does not accept an invalid JSON response", async () => {
    fetchMock.mockResolvedValue(new Response("upstream error", { status: 200 }));
    await expect(saveGeneralProfile({ bio: "hello" }, "owner-a")).rejects.toThrow(
      "Your profile wasn't saved"
    );
  });

  it("provides a retry action for a network failure", async () => {
    fetchMock.mockRejectedValue(new Error("network unavailable"));
    await expect(saveGeneralProfile({ bio: "hello" }, "owner-a")).rejects.toThrow(
      "Check your connection and try again"
    );
  });
});
