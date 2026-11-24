"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

export function HomeFeedUnavailable() {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  return (
    <div
      role="alert"
      aria-label="Feed temporarily unavailable"
      aria-live="polite"
      aria-busy={isPending}
      className="py-12 px-4 text-center space-y-4"
    >
      <p className="text-small font-medium text-text-secondary">Feed temporarily unavailable</p>
      <p className="text-tiny text-text-muted">
        We couldn&apos;t load your feed. Please try again.
      </p>
      <Button
        variant="outline"
        className="min-h-11"
        disabled={isPending}
        onClick={() => {
          if (!isPending) startTransition(() => router.refresh());
        }}
      >
        {isPending ? "Retrying…" : "Try again"}
      </Button>
    </div>
  );
}
