export type ReviewStatus = "pending" | "approved" | "rejected";

export function reviewStatus(value: unknown): ReviewStatus | undefined {
  return value === "pending" || value === "approved" || value === "rejected" ? value : undefined;
}

export const reviewLabels = {
  pending: "Pending review",
  approved: "Approved",
  rejected: "Not approved",
  unavailable: "Review status unavailable",
};

export function ownerReview(data: unknown, postId: string, owner: string) {
  if (!data || typeof data !== "object" || !owner || !postId) return;
  const result = data as { success?: unknown; canView?: unknown; post?: Record<string, unknown> };
  if (
    result.success !== true ||
    result.canView !== true ||
    result.post?.id !== postId ||
    result.post.creator_id !== owner
  )
    return;
  return reviewStatus(result.post.review_status);
}
