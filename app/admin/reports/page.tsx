"use client";

import { useState, useEffect, useLayoutEffect, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { FileText, User, MessageSquare, Calendar } from "@/lib/icons";
import { Analytics } from "@/lib/analytics";
import { formatDistanceToNow } from "date-fns";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import Link from "next/link";
import { DEFAULT_AVATAR_FAN } from "@/lib/image-fallbacks";
import { useAuth } from "@/contexts/auth-context";
import { useSkeletonMetric } from "@/hooks/use-skeleton-metric";

import {
  canResolveReport,
  readReports,
  readResolution,
  ReportRequests,
  type Report,
  type ResolutionAction,
} from "@/components/admin/report-protocol";

export default function ReportsPage() {
  const router = useRouter();
  const auth = useAuth();
  const userId = auth.authenticated ? auth.user?.id : undefined;
  const isAdmin = auth.profile?.role === "admin";

  useEffect(() => {
    if (!userId) router.replace("/auth");
    else if (!isAdmin) router.replace("/home");
  }, [router, userId, isAdmin]);

  // Remounting discards the previous administrator's list, notes and requests immediately.
  return userId && isAdmin ? <ReportsInbox key={userId} /> : null;
}

function ReportsInbox() {
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const refreshRef = useRef<HTMLButtonElement | null>(null);
  const mountedRef = useRef(false);
  const [requests] = useState(() => new ReportRequests());
  const [committed] = useState(() => new Set<string>());
  const [isLoading, setIsLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [reports, setReports] = useState<Report[]>([]);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [resolutionAction, setResolutionAction] = useState<ResolutionAction | null>(null);
  const [resolutionNotes, setResolutionNotes] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [resolutionError, setResolutionError] = useState<string | null>(null);
  useSkeletonMetric("admin_reports_page", isLoading);

  const loadReports = useCallback(async () => {
    const request = requests.beginLoad();
    setIsLoading(true);
    setLoadError(null);
    try {
      const response = await fetch("/api/admin/reports", {
        signal: request.signal,
        cache: "no-store",
      });
      const nextReports = await readReports(response);
      if (request.signal.aborted) return;
      setReports(nextReports.filter((report) => !committed.has(report.id)));
      setHasLoaded(true);
      setSubmitted(false);
    } catch (error) {
      if (request.signal.aborted) return;
      setLoadError(
        error instanceof Error && !(error instanceof TypeError)
          ? error.message
          : "Unable to load reports. Please retry."
      );
    } finally {
      if (!request.signal.aborted) setIsLoading(false);
    }
  }, [requests, committed]);

  // Cancel during unmount commit so the previous identity cannot emit a late toast.
  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requests.cancel();
    };
  }, [requests]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const handleResolve = async (reportId: string, action: ResolutionAction) => {
    const report = reports.find((item) => item.id === reportId);
    if (!report || committed.has(reportId) || !canResolveReport(report.reported_type, action))
      return;
    if (resolutionNotes.length > 2000) {
      setResolutionError("Resolution notes must be 2,000 characters or fewer.");
      return;
    }
    // A synchronous lock covers double clicks before React has rendered disabled buttons.
    const request = requests.beginMutation();
    if (!request) return;
    setIsLoading(false);
    setIsSubmitting(true);
    setResolutionError(null);
    try {
      const response = await fetch("/api/admin/reports", {
        method: "PATCH",
        signal: request.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reportId, action, notes: resolutionNotes.trim() || undefined }),
      });
      await readResolution(response);
      if (request.signal.aborted) return;
      committed.add(reportId);
      setReports((items) => items.filter((item) => item.id !== reportId));
      setSubmitted(true);
      setResolvingId(null);
      setResolutionAction(null);
      setResolutionNotes("");
      toast.success("Report resolved");
      // Analytics cannot turn a confirmed server action into a retryable mutation error.
      try {
        Analytics.adminReportResolved(reportId, action, report.reported_type);
      } catch {
        // The server resolution is already committed.
      }
      void loadReports();
    } catch (error) {
      if (request.signal.aborted) return;
      setResolutionError(
        error instanceof Error && !(error instanceof TypeError)
          ? error.message
          : "The resolution could not be confirmed. Refresh reports before trying again."
      );
    } finally {
      requests.finishMutation(request);
      if (!request.signal.aborted) setIsSubmitting(false);
    }
  };

  const getReportTypeIcon = (type: string) => {
    switch (type) {
      case "post":
        return <FileText className="w-4 h-4" />;
      case "user":
        return <User className="w-4 h-4" />;
      case "comment":
        return <MessageSquare className="w-4 h-4" />;
      default:
        return null;
    }
  };

  const getReportTypeLabel = (type: string) => {
    switch (type) {
      case "post":
        return "Post";
      case "user":
        return "User";
      case "comment":
        return "Comment";
      default:
        return type;
    }
  };

  if (isLoading && !hasLoaded) {
    return (
      <div role="status" aria-label="Loading reports" className="animate-pulse space-y-4 max-w-4xl">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-48 bg-surface-raised rounded-2xl"></div>
        ))}
      </div>
    );
  }

  return (
    <div className="max-w-4xl">
      <div className="mb-8">
        <h1 className="text-h1 text-text-primary mb-2">Reports</h1>
        <p className="text-text-tertiary">Review and resolve user reports</p>
        <Button
          ref={refreshRef}
          variant="outline"
          className="min-h-[44px] mt-4"
          aria-disabled={isLoading || isSubmitting}
          onClick={() => {
            if (!isLoading && !isSubmitting) void loadReports();
          }}
        >
          Refresh reports
        </Button>
      </div>
      <div className="bento-grid mb-6">
        <div className="bento-2x1 card-block p-5">
          <p className="text-small text-text-tertiary">
            {loadError && hasLoaded ? "Pending (last loaded)" : "Pending"}
          </p>
          <p className="text-h2 text-wine-text">{hasLoaded ? reports.length : "Unavailable"}</p>
        </div>
      </div>
      {loadError ? (
        <div role="alert" className="card-block p-5 mb-6 space-y-3">
          <p>
            {submitted
              ? "The resolution was submitted, but the reports list could not be refreshed. "
              : ""}
            {loadError}
          </p>
          <Button
            className="min-h-[44px]"
            variant="outline"
            disabled={isSubmitting}
            onClick={() => void loadReports()}
          >
            Retry loading reports
          </Button>
        </div>
      ) : isLoading ? (
        <p role="status" className="mb-4">
          Refreshing reports…
        </p>
      ) : null}

      {!hasLoaded ? null : reports.length === 0 && !loadError && !isLoading ? (
        <div className="card-block p-12 text-center">
          <p className="text-text-tertiary">No pending reports</p>
        </div>
      ) : (
        <div className="space-y-6">
          {reports.map((report) => (
            <div key={report.id} className="card-block p-6">
              <div className="flex items-start gap-6">
                <Avatar className="w-12 h-12">
                  <AvatarImage src={report.reporter?.avatar_url || DEFAULT_AVATAR_FAN} />
                  <AvatarFallback className="bg-[var(--wine-tint)] text-wine-text">
                    {report.reporter?.display_name?.[0]?.toUpperCase() || "R"}
                  </AvatarFallback>
                </Avatar>

                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-3 mb-3">
                    <div className="flex items-center gap-2">
                      {getReportTypeIcon(report.reported_type)}
                      <span className="font-semibold text-text-primary">
                        {getReportTypeLabel(report.reported_type)}
                      </span>
                    </div>
                    <Badge className="bg-brand-secondary/10 text-wine-text border-brand-secondary/20 rounded-lg">
                      Pending
                    </Badge>
                    <span className="text-tiny text-text-tertiary flex items-center gap-1">
                      <Calendar className="w-3 h-3" />
                      {formatDistanceToNow(new Date(report.created_at), { addSuffix: true })}
                    </span>
                  </div>

                  <div className="space-y-2 mb-4">
                    <div>
                      <span className="text-small font-medium text-text-primary">Reason: </span>
                      <span className="text-small text-text-tertiary">{report.reason}</span>
                    </div>
                    {report.description && (
                      <div>
                        <span className="text-small font-medium text-text-primary">
                          Description:{" "}
                        </span>
                        <span className="text-small text-text-tertiary">{report.description}</span>
                      </div>
                    )}
                    <div>
                      <span className="text-small font-medium text-text-primary">
                        Reported by:{" "}
                      </span>
                      <span className="text-small text-text-tertiary">
                        {report.reporter?.display_name || `User ${report.reporter_id.slice(0, 8)}`}
                      </span>
                    </div>
                  </div>

                  {report.reported_type === "user" && (
                    <p className="text-small text-text-tertiary break-all mb-4">
                      <span className="font-medium text-text-primary">Reported user ID: </span>
                      {report.reported_id}
                    </p>
                  )}

                  {/* Actions */}
                  <div className="flex flex-wrap gap-3 pt-4 border-t border-border-base">
                    {report.reported_type === "post" && (
                      <Button
                        asChild
                        variant="outline"
                        size="sm"
                        className="min-h-[44px] border-border-base bg-surface-base hover:bg-surface-raised rounded-xl"
                      >
                        <Link href={`/posts/${report.reported_id}`}>View Post</Link>
                      </Button>
                    )}
                    {report.reported_type !== "comment" && (
                      <Button
                        disabled={isSubmitting || isLoading}
                        onClick={(event) => {
                          openerRef.current = event.currentTarget;
                          setResolvingId(report.id);
                          setResolutionError(null);
                          setResolutionNotes("");
                          setResolutionAction(report.reported_type === "post" ? "delete" : "ban");
                        }}
                        variant="outline"
                        size="sm"
                        className="min-h-[44px] border-error text-error hover:bg-error/10 rounded-xl"
                      >
                        {report.reported_type === "post" ? "Delete Content" : "Ban User"}
                      </Button>
                    )}
                    <Button
                      disabled={isSubmitting || isLoading}
                      onClick={(event) => {
                        openerRef.current = event.currentTarget;
                        setResolvingId(report.id);
                        setResolutionAction("no_violation");
                        setResolutionError(null);
                        setResolutionNotes("");
                      }}
                      variant="outline"
                      size="sm"
                      className="min-h-[44px] border-success text-success hover:bg-success/10 rounded-xl"
                    >
                      No Violation
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Resolution Dialog */}
      <AlertDialog
        open={resolvingId !== null && resolutionAction !== null}
        onOpenChange={(open) => {
          if (!open && !isSubmitting) {
            setResolvingId(null);
            setResolutionAction(null);
            setResolutionNotes("");
            setResolutionError(null);
          }
        }}
      >
        <AlertDialogContent
          className="bg-surface-base border-border-base rounded-2xl"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (!mountedRef.current) return;
            const opener = openerRef.current;
            if (opener?.isConnected && !opener.disabled) opener.focus();
            else refreshRef.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle className="text-text-primary">
              {resolutionAction === "delete"
                ? "Delete Content"
                : resolutionAction === "ban"
                  ? "Ban User"
                  : "Mark as No Violation"}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-text-tertiary">
              {resolutionAction === "delete"
                ? "This hides the reported post from content views."
                : resolutionAction === "ban"
                  ? "This blocks the account from protected features."
                  : "This will mark the report as resolved with no violation found."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="resolution_notes">Resolution Notes (Optional)</Label>
              <Textarea
                id="resolution_notes"
                maxLength={2000}
                disabled={isSubmitting}
                aria-describedby="resolution_notes_limit"
                value={resolutionNotes}
                onChange={(e) => setResolutionNotes(e.target.value)}
                placeholder="Add any notes about this resolution..."
                className="bg-surface-base border-border-base rounded-xl"
                rows={3}
              />
              <p id="resolution_notes_limit" className="text-small text-text-tertiary">
                {resolutionNotes.length}/2,000 characters
              </p>
            </div>
          </div>
          {resolutionError && (
            <div className="mb-4 space-y-3">
              <p role="alert" className="text-error">
                {resolutionError}
              </p>
              <Button
                variant="outline"
                className="min-h-[44px]"
                disabled={isSubmitting}
                onClick={() => {
                  setResolvingId(null);
                  setResolutionAction(null);
                  setResolutionNotes("");
                  setResolutionError(null);
                  void loadReports();
                }}
              >
                Close and refresh reports
              </Button>
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel
              disabled={isSubmitting}
              className="min-h-[44px] border-border-base bg-surface-base hover:bg-surface-raised rounded-xl"
            >
              Cancel
            </AlertDialogCancel>
            <Button
              disabled={isSubmitting}
              onClick={() => {
                if (resolvingId && resolutionAction)
                  void handleResolve(resolvingId, resolutionAction);
              }}
              className={`min-h-[44px] rounded-xl ${
                resolutionAction === "no_violation"
                  ? "bg-success hover:bg-success/90"
                  : "bg-error hover:bg-error/90"
              }`}
            >
              {isSubmitting ? "Submitting…" : "Confirm"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
