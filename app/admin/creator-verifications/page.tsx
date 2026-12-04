"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Check, X, Calendar } from "@/lib/icons";
import { KycStatusBadge } from "@/components/kyc/kyc-status-badge";
import type { KycStatus } from "@/lib/kyc/kyc-status";
import { useAuth } from "@/contexts/auth-context";
import { format } from "date-fns";
import { DEFAULT_AVATAR_FAN } from "@/lib/image-fallbacks";

interface Verification {
  id: string;
  user_id: string;
  status: string;
  created_at: string;
  kyc_provider?: string;
  user?: {
    display_name?: string;
    avatar_url?: string;
  };
}

export default function CreatorVerificationsPage() {
  const router = useRouter();
  const auth = useAuth();
  const [isLoading, setIsLoading] = useState(true);
  const [verifications, setVerifications] = useState<Verification[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const userId = auth.authenticated ? (auth.user?.id ?? null) : null;
  const role = auth.profile?.role;
  const adminId = role === "admin" ? userId : null;

  useEffect(() => {
    if (!userId) {
      router.push("/auth");
      return;
    }
    if (role && role !== "admin") {
      router.push("/home");
      return;
    }
    if (!adminId) return;

    const controller = new AbortController();
    const loadData = async () => {
      try {
        setIsLoading(true);
        setLoadError(false);
        setVerifications([]);
        const res = await fetch("/api/admin/kyc", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!res.ok) throw new Error("Failed to load verifications");
        const data = await res.json();
        if (!Array.isArray(data?.verifications)) throw new Error("Invalid verification response");
        if (controller.signal.aborted) return;
        setVerifications(data.verifications);
      } catch {
        if (controller.signal.aborted) return;
        setLoadError(true);
      } finally {
        if (!controller.signal.aborted) {
          setLoadedFor(adminId);
          setIsLoading(false);
        }
      }
    };

    loadData();
    return () => controller.abort();
  }, [router, userId, role, adminId, retry]);

  if (!adminId) return null;

  if (isLoading || loadedFor !== adminId) {
    return (
      <div className="animate-pulse space-y-4 max-w-4xl">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-48 bg-surface-raised rounded-2xl"></div>
        ))}
      </div>
    );
  }

  return (
    <div className="max-w-4xl">
      <div className="mb-8">
        <h1 className="text-h1 text-text-primary mb-2">Creator Verifications</h1>
        <p className="text-text-tertiary">
          Manual approval and rejection are temporarily unavailable. Existing applications remain
          visible.
        </p>
      </div>
      <div className="bento-grid mb-6">
        <div className="bento-2x1 card-block p-5">
          <p className="text-small text-text-tertiary">Pending</p>
          <p className="text-h2 text-wine-text">
            {loadError ? "Unavailable" : verifications.length}
          </p>
        </div>
      </div>

      {loadError ? (
        <div role="alert" className="text-error">
          <p>Verification records are temporarily unavailable.</p>
          <Button onClick={() => setRetry((value) => value + 1)}>Try again</Button>
        </div>
      ) : verifications.length === 0 ? (
        <div className="card-block p-12 text-center">
          <p className="text-text-tertiary">No pending verifications</p>
        </div>
      ) : (
        <div className="space-y-6">
          {verifications.map((verification) => (
            <div key={verification.id} className="card-block p-6">
              <div className="flex items-start gap-6">
                <Avatar className="w-16 h-16">
                  <AvatarImage src={verification.user?.avatar_url || DEFAULT_AVATAR_FAN} />
                  <AvatarFallback className="bg-[var(--wine-tint)] text-wine-text">
                    {verification.user?.display_name?.[0]?.toUpperCase() || "U"}
                  </AvatarFallback>
                </Avatar>

                <div className="flex-1">
                  <div className="flex items-center gap-3 mb-4">
                    <h3 className="text-lg font-semibold text-text-primary">
                      {verification.user?.display_name ||
                        `User ${verification.user_id.slice(0, 8)}`}
                    </h3>
                    <KycStatusBadge status={verification.status as KycStatus} />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
                    <div className="flex items-center gap-2 text-small text-text-tertiary">
                      <Calendar className="w-4 h-4" />
                      <span>
                        Submitted: {format(new Date(verification.created_at), "MMM d, yyyy")}
                      </span>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex gap-3 pt-4 border-t border-border-base">
                    <Button
                      disabled
                      title="Manual review is temporarily unavailable"
                      className="flex-1 rounded-xl"
                    >
                      <Check className="w-4 h-4 mr-2" />
                      Approve
                    </Button>
                    <Button
                      disabled
                      title="Manual review is temporarily unavailable"
                      variant="outline"
                      className="flex-1 border-error text-error hover:bg-error/10 rounded-xl"
                    >
                      <X className="w-4 h-4 mr-2" />
                      Reject
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
