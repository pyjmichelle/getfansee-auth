"use client";

import Link from "next/link";
import { PageShell } from "@/components/page-shell";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/auth-context";

export default function CreatorUpgradePage() {
  const { authenticated, user, profile } = useAuth();
  const currentUser =
    authenticated && user && profile
      ? {
          username: profile.display_name || "user",
          role: profile.role === "creator" ? ("creator" as const) : ("fan" as const),
          avatar: profile.avatar_url || undefined,
        }
      : null;

  return (
    <PageShell theme="neutral" user={currentUser} maxWidth="2xl">
      <section className="my-6 rounded-3xl border border-white/15 bg-neutral-950 p-5 md:p-8">
        <h1 className="text-h1 text-text-primary mb-3">Creator access</h1>
        <p className="text-text-secondary">
          New Creator approvals are currently unavailable. Identity verification alone does not
          grant Creator access.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          {currentUser?.role === "creator" && (
            <Button asChild className="min-h-11">
              <Link href="/creator/studio">Open Creator Studio</Link>
            </Button>
          )}
          <Button asChild variant="outline" className="min-h-11">
            <Link href="/me">My account</Link>
          </Button>
        </div>
      </section>
    </PageShell>
  );
}
