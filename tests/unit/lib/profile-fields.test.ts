import { describe, expect, it } from "vitest";
import { generalProfileSchema, creatorProfileSchema } from "@/lib/profile-fields";

describe("shared profile fields", () => {
  it("preserves omitted fields and accepts explicit clears", () => {
    expect(generalProfileSchema.parse({})).toEqual({});
    expect(generalProfileSchema.parse({ display_name: null, bio: null, avatar_url: null })).toEqual(
      {
        display_name: null,
        bio: null,
        avatar_url: null,
      }
    );
  });

  it("trims text without treating omitted fields as clears", () => {
    expect(generalProfileSchema.parse({ display_name: " Alice ", bio: "  " })).toEqual({
      display_name: "Alice",
      bio: "",
    });
  });

  it.each([
    ["display_name", 80],
    ["bio", 1000],
    ["category", 40],
  ] as const)("enforces %s length boundary", (field, max) => {
    expect(creatorProfileSchema.safeParse({ [field]: "x".repeat(max) }).success).toBe(true);
    expect(creatorProfileSchema.safeParse({ [field]: "x".repeat(max + 1) }).success).toBe(false);
  });

  it.each(["display_name", "bio", "avatar_url", "category"])("rejects non-string %s", (field) => {
    for (const value of [1, true, {}, []]) {
      expect(creatorProfileSchema.safeParse({ [field]: value }).success).toBe(false);
    }
  });

  it.each([null, [], "name", 42, false])("rejects non-object payload %j", (value) => {
    expect(generalProfileSchema.safeParse(value).success).toBe(false);
  });

  it("strips privileged fields and general category", () => {
    expect(
      generalProfileSchema.parse({
        display_name: "Alice",
        id: "victim",
        userId: "victim",
        role: "admin",
        age_verified: true,
        category: "new",
      })
    ).toEqual({ display_name: "Alice" });
    expect(creatorProfileSchema.parse({ category: null, role: "admin" })).toEqual({
      category: null,
    });
  });

  it.each(["https://cdn.example.com/avatar.png", "http://localhost:54321/avatar.png", "", null])(
    "accepts supported avatar value %j",
    (avatar_url) => {
      expect(generalProfileSchema.safeParse({ avatar_url }).success).toBe(true);
    }
  );

  it.each([
    "javascript:alert(1)",
    "data:image/svg+xml,<svg/>",
    "file:///etc/passwd",
    "blob:https://example.com/123",
    "//evil.example/avatar",
    "/relative/avatar.png",
    "https://user:password@example.com/avatar",
    "not a URL",
  ])("rejects dangerous or unsupported avatar URL %s", (avatar_url) => {
    expect(generalProfileSchema.safeParse({ avatar_url }).success).toBe(false);
  });

  it("enforces avatar length", () => {
    const prefix = "https://example.com/";
    expect(
      generalProfileSchema.safeParse({ avatar_url: prefix + "a".repeat(2048 - prefix.length) })
        .success
    ).toBe(true);
    expect(
      generalProfileSchema.safeParse({ avatar_url: prefix + "a".repeat(2049 - prefix.length) })
        .success
    ).toBe(false);
  });
});
