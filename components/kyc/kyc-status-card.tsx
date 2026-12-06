"use client";

import { useCallback, useEffect, useMemo, useSyncExternalStore, useRef } from "react";
import {
  Shield,
  Clock,
  Loader2,
  CheckCircle,
  XCircle,
  AlertTriangle,
  AlertCircle,
  ArrowRight,
} from "@/lib/icons";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { KycStatusBadge } from "./kyc-status-badge";
import { KycVerificationButton } from "./kyc-verification-button";
import { KYC_STATUS, type KycStatus, getKycStatusMeta } from "@/lib/kyc/kyc-status";
import { toast } from "sonner";
import { useAuth } from "@/contexts/auth-context";
import { canEnterCreatorStudio, createIdentityReader } from "./identity-access";

interface KycStatusCardProps {
  className?: string;
  onStatusChange?: (status: KycStatus) => void;
  approvedHref?: string;
}

const STATUS_ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  [KYC_STATUS.NOT_STARTED]: Shield,
  [KYC_STATUS.INITIATED]: Clock,
  [KYC_STATUS.IN_PROGRESS]: Loader2,
  [KYC_STATUS.SUBMITTED]: Clock,
  [KYC_STATUS.APPROVED]: CheckCircle,
  [KYC_STATUS.DECLINED]: XCircle,
  [KYC_STATUS.EXPIRED]: AlertTriangle,
  [KYC_STATUS.RESUBMISSION_REQUIRED]: AlertTriangle,
  [KYC_STATUS.ERROR]: AlertCircle,
};

const STATUS_ICON_COLOR: Record<string, string> = {
  [KYC_STATUS.NOT_STARTED]: "text-wine-text",
  [KYC_STATUS.INITIATED]: "text-[var(--premium)]",
  [KYC_STATUS.IN_PROGRESS]: "text-[var(--premium)]",
  [KYC_STATUS.SUBMITTED]: "text-[var(--premium)]",
  [KYC_STATUS.APPROVED]: "text-emerald-400",
  [KYC_STATUS.DECLINED]: "text-red-400",
  [KYC_STATUS.EXPIRED]: "text-[var(--premium)]",
  [KYC_STATUS.RESUBMISSION_REQUIRED]: "text-[var(--premium)]",
  [KYC_STATUS.ERROR]: "text-red-400",
};

const STATUS_BG_COLOR: Record<string, string> = {
  [KYC_STATUS.NOT_STARTED]: "bg-brand-primary/10",
  [KYC_STATUS.INITIATED]: "bg-[var(--premium)]/10",
  [KYC_STATUS.IN_PROGRESS]: "bg-[var(--premium)]/10",
  [KYC_STATUS.SUBMITTED]: "bg-[var(--premium)]/10",
  [KYC_STATUS.APPROVED]: "bg-emerald-500/10",
  [KYC_STATUS.DECLINED]: "bg-red-500/10",
  [KYC_STATUS.EXPIRED]: "bg-[var(--premium)]/10",
  [KYC_STATUS.RESUBMISSION_REQUIRED]: "bg-[var(--premium)]/10",
  [KYC_STATUS.ERROR]: "bg-red-500/10",
};

export function KycStatusCard(props: KycStatusCardProps) {
  const auth = useAuth();
  const ownerId = auth.authenticated ? (auth.user?.id ?? null) : null;
  return (
    <OwnerIdentityCard
      key={ownerId ?? "signed-out"}
      {...props}
      ownerId={ownerId}
      canEnterStudio={canEnterCreatorStudio(auth, ownerId)}
    />
  );
}

function OwnerIdentityCard({
  className,
  onStatusChange,
  approvedHref,
  ownerId,
  canEnterStudio,
}: KycStatusCardProps & { ownerId: string | null; canEnterStudio: boolean }) {
  const reader = useMemo(() => createIdentityReader(ownerId), [ownerId]);
  const {
    status: knownStatus,
    loading,
    error,
  } = useSyncExternalStore(reader.subscribe, reader.getSnapshot, reader.getSnapshot);
  const prevStatusRef = useRef<KycStatus | null>(null);
  const callbackRef = useRef(onStatusChange);
  callbackRef.current = onStatusChange;
  const activeRef = useRef(false);
  const fetchStatus = useCallback(() => reader.refresh(), [reader]);

  useEffect(() => {
    activeRef.current = true;
    void fetchStatus();
    return () => {
      activeRef.current = false;
      reader.cancel();
    };
  }, [fetchStatus, reader]);

  useEffect(() => {
    if (!knownStatus || error) return;
    if (prevStatusRef.current !== null && prevStatusRef.current !== knownStatus) {
      callbackRef.current?.(knownStatus);
    }
    prevStatusRef.current = knownStatus;
  }, [knownStatus, error]);

  useEffect(() => {
    if (!knownStatus || error || loading || !getKycStatusMeta(knownStatus).isPending) return;
    const timer = setTimeout(() => void fetchStatus(), 5000);
    return () => clearTimeout(timer);
  }, [knownStatus, error, loading, fetchStatus]);

  const handleStartVerification = useCallback(async () => {
    try {
      const res = await fetch("/api/kyc/session", { method: "POST" });
      const json = await res.json();
      if (!activeRef.current) return;

      if (!res.ok || !json.success) {
        toast.error(json.message ?? "Failed to start verification. Please try again.");
        return;
      }

      // Use Didit SDK if available, otherwise redirect
      if (json.verificationUrl) {
        try {
          const { DiditSdk } = await import("@didit-protocol/sdk-web");

          if (!activeRef.current) return;
          DiditSdk.shared.onComplete = (result: { type: string }) => {
            if (result.type === "completed" || result.type === "dismissed") {
              if (activeRef.current) void fetchStatus();
            }
          };

          DiditSdk.shared.startVerification({ url: json.verificationUrl });
        } catch {
          // SDK not available — fall back to redirect
          if (activeRef.current) window.location.href = json.verificationUrl;
        }
      }

      // Refresh status after initiating
      if (activeRef.current) void fetchStatus();
    } catch {
      if (!activeRef.current) return;
      toast.error("Unable to connect. Please check your internet and try again.");
    }
  }, [fetchStatus]);

  const status = knownStatus ?? KYC_STATUS.NOT_STARTED;
  const meta = getKycStatusMeta(status);
  const IconComponent = STATUS_ICON_MAP[status] ?? Shield;
  const iconColor = STATUS_ICON_COLOR[status] ?? "text-wine-text";
  const bgColor = STATUS_BG_COLOR[status] ?? "bg-brand-primary/10";

  return (
    <div className={cn("card-block p-6 min-h-[280px] flex flex-col", className)}>
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-lg font-semibold text-text-primary">Identity Verification</h3>
        {knownStatus && status !== KYC_STATUS.NOT_STARTED && <KycStatusBadge status={status} />}
      </div>

      {/* Content — flex-1 keeps the card height stable */}
      <div className="flex-1 flex flex-col items-center justify-center text-center px-2">
        {error && (
          <div role="alert" className="text-small text-error mb-4">
            <p>{error}</p>
            {knownStatus && <p>Showing the last successfully loaded status.</p>}
          </div>
        )}
        {!ownerId ? (
          <p>Sign in to view your identity verification status.</p>
        ) : loading && !knownStatus ? (
          <Loader2 className="w-8 h-8 text-text-tertiary mb-4" />
        ) : knownStatus ? (
          <>
            <div
              className={cn(
                "w-14 h-14 rounded-full flex items-center justify-center mb-4",
                bgColor
              )}
            >
              <IconComponent className={cn("w-7 h-7", iconColor)} />
            </div>
            <p className="text-small text-text-secondary max-w-md leading-relaxed">
              {meta.description}
            </p>
            {status === KYC_STATUS.APPROVED && (
              <p className="text-tiny text-emerald-500 mt-2 font-medium">
                Identity approval does not grant Creator access.
                {!canEnterStudio &&
                  " Creator access requires separate review. Manual review is not currently available."}
              </p>
            )}
          </>
        ) : null}
      </div>

      {/* Action — fixed height bottom area */}
      <div className="mt-4 flex justify-center min-h-[48px]">
        {error ? (
          <Button onClick={() => void fetchStatus()} disabled={loading}>
            Retry status
          </Button>
        ) : !loading &&
          knownStatus &&
          status === KYC_STATUS.APPROVED &&
          approvedHref &&
          canEnterStudio ? (
          <Button
            asChild
            variant="default"
            size="lg"
            className="w-full sm:w-auto text-white shadow-glow hover-bold"
          >
            <a href={approvedHref}>
              Open Creator Studio <ArrowRight className="w-4 h-4 ml-2" />
            </a>
          </Button>
        ) : !loading && knownStatus ? (
          <KycVerificationButton
            status={status}
            onStartVerification={handleStartVerification}
            className="w-full sm:w-auto text-white shadow-glow hover-bold"
          />
        ) : null}
      </div>
    </div>
  );
}
