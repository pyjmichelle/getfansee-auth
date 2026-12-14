import { UUID_RE } from "@/lib/media-contract";
import PublishSuccessPageClient from "./PublishSuccessPageClient";

export default async function PublishSuccessPage({
  searchParams,
}: {
  searchParams: Promise<{ postId?: string | string[] }>;
}) {
  const { postId } = await searchParams;
  return (
    <PublishSuccessPageClient
      postId={typeof postId === "string" && UUID_RE.test(postId) ? postId : undefined}
    />
  );
}
