"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { parseCreatorDraft, type CreatorDraft } from "@/lib/creator-draft";
import { FileText } from "@/lib/icons";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

type Preview = Pick<CreatorDraft, "version" | "title" | "content"> & { attachments: number };
type State =
  | { status: "closed" | "loading" | "empty" | "deleted" }
  | { status: "error"; message: string }
  | { status: "ready" | "deleting"; draft: Preview };

// Keyed by owner so an account change also removes any visible preview or dialog.
export function PrivateDraft({ ownerId }: { ownerId: string }) {
  const [state, setState] = useState<State>({ status: "closed" });
  const [confirm, setConfirm] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const expanded = state.status !== "closed";
  const deleting = state.status === "deleting";

  async function loadOrDelete(version?: string) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    if (version && state.status === "ready") setState({ ...state, status: "deleting" });
    else setState({ status: "loading" });
    try {
      const response = await fetch("/api/creator/draft", {
        method: version ? "DELETE" : "GET",
        cache: "no-store",
        headers: { "X-Expected-User-Id": ownerId, "Content-Type": "application/json" },
        body: version ? JSON.stringify({ version }) : undefined,
        signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      });
      if (signal.aborted) return;
      if (response.status === 409) {
        setState({
          status: "error",
          message: "Your draft or session changed. Reload before continuing.",
        });
        return;
      }
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (signal.aborted) return;
      if (version) {
        if (result?.success !== true) throw new Error();
        setState({ status: "deleted" });
      } else if (result?.draft === null) {
        setState({ status: "empty" });
      } else {
        const draft = parseCreatorDraft(result.draft);
        setState({
          status: "ready",
          draft: {
            title: draft.title,
            content: draft.content,
            version: draft.version,
            attachments: draft.mediaFiles?.length ?? 0,
          },
        });
      }
    } catch {
      if (!signal.aborted) {
        setState({
          status: "error",
          message: version
            ? "Could not confirm deletion. Reload to check your draft."
            : "Could not load your draft.",
        });
      }
    } finally {
      if (!signal.aborted) setConfirm(false);
    }
  }

  return (
    <section className="cl-draft" aria-label="Private draft">
      <Button
        ref={toggle}
        variant="ghost"
        aria-expanded={expanded}
        aria-controls="private-draft-panel"
        onClick={() => {
          if (expanded) {
            request.current?.abort();
            setState({ status: "closed" });
          } else void loadOrDelete();
        }}
      >
        <FileText size={17} aria-hidden="true" />
        Private draft
        <span aria-hidden="true">{expanded ? "−" : "+"}</span>
      </Button>
      <div id="private-draft-panel" hidden={!expanded}>
        <p>
          Save one draft with text, media, tags and settings. Publishing moves used attachments to
          the post and keeps your saved text.
        </p>
        {state.status === "loading" && <p role="status">Loading draft…</p>}
        {state.status === "empty" && <p role="status">No saved draft yet.</p>}
        {state.status === "deleted" && <p role="status">Draft deleted.</p>}
        {state.status === "error" && (
          <>
            <p role="alert">{state.message}</p>
            <Button
              variant="outline"
              onClick={() => {
                toggle.current?.focus();
                void loadOrDelete();
              }}
            >
              Reload draft
            </Button>
          </>
        )}
        {(state.status === "ready" || state.status === "deleting") && (
          <>
            <h2 dir="auto">
              {state.draft.title.trim() || state.draft.content.trim().slice(0, 120)}
            </h2>
            {state.draft.attachments > 0 && (
              <p>
                {state.draft.attachments}{" "}
                {state.draft.attachments === 1 ? "attachment" : "attachments"}
              </p>
            )}
            <div className="cl-draft-actions">
              <Button asChild>
                <Link prefetch={false} href={`/creator/new-post?draft=${state.draft.version}`}>
                  Continue editing
                </Link>
              </Button>
              <AlertDialog
                open={confirm}
                onOpenChange={(open) => {
                  if (!deleting) setConfirm(open);
                }}
              >
                <AlertDialogTrigger asChild>
                  <Button ref={deleteButton} variant="outline">
                    Delete draft
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent
                  className="gfs-v6 gfs-neutral cl-delete-dialog"
                  onCloseAutoFocus={(event) => {
                    if (!deleteButton.current?.isConnected) {
                      toggle.current?.focus();
                      event.preventDefault();
                    }
                  }}
                >
                  <AlertDialogHeader>
                    <AlertDialogTitle>Delete your private draft?</AlertDialogTitle>
                    <AlertDialogDescription>
                      This deletes your draft. Published posts stay in your library.
                      {state.draft.attachments > 0 &&
                        " You can still use the detached uploads in an open editor for up to 24 hours."}
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      data-slot="button"
                      disabled={deleting}
                      onClick={(event) => {
                        event.preventDefault();
                        void loadOrDelete(state.draft.version);
                      }}
                    >
                      {deleting ? "Deleting…" : "Delete"}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
