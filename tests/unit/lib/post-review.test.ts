import { describe, it, expect, vi } from "vitest";
vi.mock("@/app/creator/studio/post/success/PublishSuccessPageClient", () => ({
  default: () => null,
}));
import { ownerReview } from "@/lib/post-review";
import Page from "@/app/creator/studio/post/success/page";

describe("post receipt", () => {
  const id = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
  const post = { id, creator_id: "own", review_status: "approved" };
  const data = { post, success: true, canView: true };
  it.each(["approved", "pending", "rejected"])(
    "accepts %s from the current owner response",
    (status) => {
      expect(ownerReview({ ...data, post: { ...post, review_status: status } }, id, "own")).toBe(
        status
      );
    }
  );
  it.each([
    null,
    {},
    { ...data, canView: false },
    { ...data, success: false },
    { ...data, post: { ...post, review_status: "live" } },
    { ...data, post: { ...post, creator_id: "other" } },
    { ...data, post: { ...post, id: "other" } },
  ])("fails closed for %j", (input) => {
    expect(ownerReview(input, id, "own")).toBeUndefined();
  });
  it.each([undefined, "invalid", [id, id], id])(
    "accepts only a single UUID, ignores publication claims %j",
    async (postId) => {
      const searchParams = Promise.resolve({
        postId,
        type: "free",
        price: "123",
        review_status: "approved",
      });
      expect((await Page({ searchParams })).props).toEqual({
        postId: postId === id ? id : undefined,
      });
    }
  );
});
