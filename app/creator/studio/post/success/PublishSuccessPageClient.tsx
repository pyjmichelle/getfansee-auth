"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PageShell } from "@/components/page-shell";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/auth-context";
import { ownerReview, reviewLabels, type ReviewStatus } from "@/lib/post-review";

const descriptions = {
  pending: "Your post is saved. Other people can’t see it while it’s being reviewed.",
  approved: "Your post passed review. Your audience settings still apply.",
  rejected: "Other people can’t see this post. Edit it to submit it for another review.",
  unavailable: "We couldn’t verify this post. Check your content library before submitting again.",
  loading: "Checking your post…",
};

function Receipt({ postId, owner }: { postId?: string; owner?: string }) {
  const [status, setStatus] = useState<ReviewStatus | "loading" | "unavailable">(
    owner && postId ? "loading" : "unavailable"
  );
  const [attempt, setAttempt] = useState(0);
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!postId || !owner) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/posts/" + postId, {
          cache: "no-store",
          signal: controller.signal,
        });
        const data = response.ok ? await response.json() : null;
        if (!controller.signal.aborted)
          setStatus(ownerReview(data, postId!, owner!) ?? "unavailable");
      } catch {
        if (!controller.signal.aborted) setStatus("unavailable");
      }
    }
    void load();
    return () => controller.abort();
  }, [postId, owner, attempt]);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.origin + "/posts/" + postId);
      setMessage("Link copied.");
    } catch {
      setMessage("Couldn’t copy the link. Open the post to copy its address.");
    }
  }

  return (
    <section className="my-8 rounded-3xl border border-white/15 bg-neutral-950 p-5 text-white sm:p-8">
      <p className="text-sm text-neutral-300">Creator studio / Post review</p>
      <div aria-live="polite" aria-atomic="true">
        <h1 className="mt-4 text-2xl font-semibold">
          {status === "loading" ? "Checking status" : reviewLabels[status]}
        </h1>
        <p className="mt-3 text-neutral-300">{descriptions[status]}</p>
        {status === "approved" && message && <p>{message}</p>}
      </div>
      <div className="mt-6 flex flex-col gap-3">
        {status === "rejected" && (
          <Button asChild>
            <Link href={"/creator/studio/post/edit/" + postId}>Edit post</Link>
          </Button>
        )}
        {status === "approved" && (
          <>
            <Button asChild>
              <Link href={"/posts/" + postId}>View post</Link>
            </Button>
            <Button variant="outline" onClick={copyLink}>
              Copy post link
            </Button>
          </>
        )}
        {postId && owner && (
          <Button
            variant="outline"
            disabled={status === "loading"}
            onClick={() => {
              setMessage("");
              setStatus("loading");
              setAttempt((a) => a + 1);
            }}
          >
            Refresh status
          </Button>
        )}
        <Button asChild variant="outline">
          <Link href="/creator/studio/post/list">Content library</Link>
        </Button>
        {owner && (
          <Button asChild variant="ghost">
            <Link href="/creator/new-post">Create another post</Link>
          </Button>
        )}
      </div>
    </section>
  );
}

export default function PublishSuccessPageClient({ postId }: { postId?: string }) {
  const auth = useAuth();
  const owner = auth.authenticated && auth.profile?.role === "creator" ? auth.user?.id : undefined;
  return (
    <PageShell
      theme="neutral"
      maxWidth="lg"
      user={
        owner
          ? {
              username: auth.profile?.display_name || "Creator",
              role: "creator",
              avatar: auth.profile?.avatar_url || undefined,
            }
          : null
      }
    >
      <Receipt key={owner + "/" + postId} postId={postId} owner={owner} />
    </PageShell>
  );
}
