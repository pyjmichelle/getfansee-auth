import { describe, expect, it } from "vitest";
import {
  MAX_IMAGE_SIZE,
  MAX_VIDEO_SIZE,
  isCanonicalMediaPath,
  validateFile,
} from "@/lib/media-contract";
import { parsePostPayload } from "@/lib/post-payload";
const owner = "11111111-1111-4111-8111-111111111111";
const id = "22222222-2222-4222-8222-222222222222";
describe("private media contract", () => {
  it.each([
    ["image/jpeg", MAX_IMAGE_SIZE],
    ["video/mp4", MAX_VIDEO_SIZE],
  ])("enforces exact %s byte limit", (type, size) => {
    expect(validateFile({ type: type as string, size: size as number }).valid).toBe(true);
    expect(validateFile({ type: type as string, size: (size as number) + 1 }).valid).toBe(false);
  });
  it.each([0, -1, Infinity, 1.5, NaN])("rejects invalid byte size %s", (size) =>
    expect(validateFile({ type: "image/jpeg", size }).valid).toBe(false)
  );
  it.each(["image/gif", "video/mov", "image/jpg", "text/html"])(
    "rejects unsupported mime %s",
    (type) => expect(validateFile({ type, size: 1 }).valid).toBe(false)
  );
  it("only accepts owner canonical immutable source paths", () => {
    expect(isCanonicalMediaPath(`${owner}/pending/${id}/source.jpg`, owner)).toBe(true);
    for (const path of [
      `${id}/pending/${owner}/source.jpg`,
      `${owner}/pending/../source.jpg`,
      `${owner}/pending/${id}/%73ource.jpg`,
      `https://evil/${owner}/pending/${id}/source.jpg`,
    ])
      expect(isCanonicalMediaPath(path, owner)).toBe(false);
  });
  it("rejects captured URLs and moderation/visibility changes on edit", () => {
    expect(() =>
      parsePostPayload({
        content: "x",
        visibility: "free",
        mediaFiles: [{ url: "https://storage/token", type: "image", fileName: "x", fileSize: 1 }],
      })
    ).toThrow();
    for (const key of ["visibility", "priceCents", "review_status", "creator_id", "removeMediaIds"])
      expect(() => parsePostPayload({ [key]: "x" }, true)).toThrow();
  });
  it("retains full completed upload metadata only", () => {
    const media = {
      uploadId: id,
      url: `/api/media/uploads/${id}`,
      type: "image",
      fileName: "a.jpg",
      fileSize: 1,
      mimeType: "image/jpeg",
    };
    expect(
      parsePostPayload({ content: "x", visibility: "free", mediaFiles: [media] }).mediaFiles
    ).toEqual([media]);
    expect(() =>
      parsePostPayload({
        content: "x",
        visibility: "free",
        mediaFiles: [{ ...media, url: "https://evil/" }],
      })
    ).toThrow();
  });
});
