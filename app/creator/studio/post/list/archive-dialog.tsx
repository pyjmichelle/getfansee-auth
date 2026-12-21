import { useEffect, useRef, useState } from "react";
import { UUID_RE } from "@/lib/media-contract";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export type ArchiveFields = { archive_version: string; archived_at: string | null };
export type ArchiveTarget = {
  id: string;
  title: string;
  version: string;
  restore: boolean;
  paid: boolean;
  opener: HTMLButtonElement;
};

export function ArchiveDialog({
  target,
  owner,
  close,
  commit,
  reload,
}: {
  target: ArchiveTarget;
  owner: string;
  close: () => void;
  commit: (fields: ArchiveFields) => void;
  reload: () => void;
}) {
  const active = useRef<AbortController | null>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const action = target.restore ? "restore" : "archive";
  const label = target.restore ? "Restore" : "Archive";

  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    []
  );
  useEffect(() => {
    if (error) alert.current?.focus();
  }, [error]);

  async function submit() {
    if (active.current || error) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    const timeout = window.setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(`/api/posts/${encodeURIComponent(target.id)}/archive`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Expected-User-Id": owner },
        body: JSON.stringify({ action, version: target.version }),
        signal: controller.signal,
      });
      if (response.status === 409) {
        if (!controller.signal.aborted)
          setError("The post or account changed. Reload the library to check its current status.");
        return;
      }
      if (!response.ok) throw Error("Unavailable");
      const data = await response.json();
      controller.signal.throwIfAborted();
      if (
        data?.success !== true ||
        typeof data.archive_version !== "string" ||
        !UUID_RE.test(data.archive_version) ||
        data.archive_version === target.version ||
        (target.restore
          ? data.archived_at !== null
          : typeof data.archived_at !== "string" || !Number.isFinite(Date.parse(data.archived_at)))
      )
        throw Error("Invalid receipt");
      commit({ archive_version: data.archive_version, archived_at: data.archived_at });
    } catch {
      if (active.current === controller)
        setError("The change could not be confirmed. Reload the library to check the post.");
    } finally {
      window.clearTimeout(timeout);
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !active.current) close();
      }}
    >
      <AlertDialogContent
        className="gfs-v6 gfs-neutral cl-delete-dialog cl-archive-dialog"
        onEscapeKeyDown={(event) => {
          if (active.current) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          const el = target.opener.isConnected
            ? target.opener
            : document.getElementById("library-heading");
          if (el) {
            el.focus();
            event.preventDefault();
          }
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{label} this post?</AlertDialogTitle>
          <AlertDialogDescription>
            <strong className="cl-archive-title">{target.title}</strong>
            {target.restore
              ? "This post will return to your profile with its original access settings."
              : "This post will leave your public profile and discovery. You can restore it from Archived."}
            {target.paid && !target.restore
              ? " Existing buyers keep access. New purchases stop."
              : null}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p role="alert" tabIndex={-1} ref={alert} className="cl-delete-error">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            data-slot="button"
            disabled={busy}
            onClick={(event) => {
              event.preventDefault();
              if (error) {
                reload();
                return;
              }
              void submit();
            }}
          >
            {error ? "Reload library" : busy ? "Saving…" : label}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
