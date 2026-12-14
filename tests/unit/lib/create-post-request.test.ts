import { expect, it } from "vitest";
import { createPostRequest } from "@/app/creator/new-post/create-post-request";
import { parsePostPayload } from "@/lib/post-payload";

const form = {
  title: " Title ",
  content: " Content ",
  price: "12.34",
  preview_enabled: false,
  watermark_enabled: true,
};
it.each(["free", "subscribers"] as const)(
  "accepts %s after switching away from PPV",
  (visibility) => {
    const wire = JSON.parse(JSON.stringify(createPostRequest({ ...form, visibility }, [])));
    expect(wire).not.toHaveProperty("priceCents");
    expect(parsePostPayload(wire)).toMatchObject({
      visibility,
      content: "Content",
      title: "Title",
    });
  }
);
it("preserves USD cents for PPV and rejects a missing price", () => {
  const wire = JSON.parse(JSON.stringify(createPostRequest({ ...form, visibility: "ppv" }, [])));
  expect(parsePostPayload(wire).priceCents).toBe(1234);
  expect(() => parsePostPayload({ ...wire, priceCents: null })).toThrow();
});
