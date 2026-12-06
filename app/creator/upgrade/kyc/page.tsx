"use client";

import { ArrowLeft } from "@/lib/icons";
import { PageShell } from "@/components/page-shell";
import { Button } from "@/components/ui/button";
import { KycStatusCard } from "@/components/kyc/kyc-status-card";
import Link from "next/link";
import { useAuth } from "@/contexts/auth-context";

export default function KYCPage() {
  const auth = useAuth();
  const currentUser =
    auth.authenticated && auth.user && auth.profile
      ? {
          username: auth.profile.display_name || "user",
          role: auth.profile.role === "creator" ? ("creator" as const) : ("fan" as const),
          avatar: auth.profile.avatar_url || undefined,
        }
      : null;

  return (
    <PageShell user={currentUser} notificationCount={0} maxWidth="2xl">
      <div className="section-block py-6">
        <Button asChild variant="ghost" size="sm" className="mb-6">
          <Link href="/creator/upgrade">
            <ArrowLeft className="w-4 h-4 mr-2" />
            Back
          </Link>
        </Button>

        <div className="mb-8">
          <h1 className="text-h1 text-text-primary mb-2">Identity Verification</h1>
          <p className="text-text-secondary">
            Identity verification and Creator access are separate. Completing this check does not
            activate a Creator account.
          </p>
        </div>

        <KycStatusCard approvedHref="/creator/studio" />

        <div className="mt-6 card-block p-5 bg-surface-raised">
          <h4 className="text-small font-medium text-text-primary mb-2">How it works</h4>
          <ol className="text-small text-text-secondary space-y-2 list-decimal list-inside">
            <li>Click &quot;Start Verification&quot; to begin the secure identity check</li>
            <li>Follow the on-screen instructions to scan your ID and complete a selfie</li>
            <li>Your identity verification status will appear here when it is available</li>
            <li>
              Creator access requires separate review. Manual review is not currently available.
            </li>
          </ol>
          <p className="text-tiny text-text-tertiary mt-3">
            Identity checks are handled by our verification partner, Didit. See our{" "}
            <Link href="/privacy" className="underline">
              Privacy Policy
            </Link>{" "}
            for information about data processing.
          </p>
        </div>
      </div>
    </PageShell>
  );
}
