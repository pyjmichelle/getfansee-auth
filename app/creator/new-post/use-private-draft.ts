import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { parseCreatorDraft, type CreatorDraft } from "@/lib/creator-draft";
import { UUID_RE } from "@/lib/media-contract";
import type { PostVisibility } from "@/lib/types";

type Form = {
  title: string;
  content: string;
  visibility: PostVisibility;
  price: string;
  preview_enabled: boolean;
  watermark_enabled: boolean;
};

const endpoint = "/api/creator/draft";

function formFromDraft(draft: CreatorDraft): Form {
  return {
    title: draft.title,
    content: draft.content,
    visibility: draft.visibility,
    price: draft.priceCents === null ? "" : (draft.priceCents / 100).toFixed(2),
    preview_enabled: draft.previewEnabled,
    watermark_enabled: draft.watermarkEnabled,
  };
}

export function usePrivateDraft(
  owner: string | null,
  setForm: Dispatch<SetStateAction<Form>>,
  setTags: Dispatch<SetStateAction<string[]>>
) {
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [version, setVersion] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [snapshot, setSnapshot] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const key = new URLSearchParams(window.location.search).get("draft");
    if (!owner || key === null) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    const signal = controller.signal;
    setLoading(true);
    async function restore() {
      try {
        if (!key || !UUID_RE.test(key) || !owner) throw Error();
        const response = await fetch(endpoint, {
          cache: "no-store",
          headers: { "X-Expected-User-Id": owner },
          signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
        });
        if (!response.ok) throw Error();
        const draft = parseCreatorDraft((await response.json()).draft);
        if (signal.aborted) return;
        if (draft.version !== key) throw Error();
        const form = formFromDraft(draft);
        setForm(form);
        setTags(draft.tagIds);
        setSnapshot(JSON.stringify([form, draft.tagIds]));
        setVersion(key);
      } catch {
        if (!signal.aborted) setUnavailable(true);
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }
    void restore();
    return () => controller.abort();
  }, [owner, setForm, setTags]);

  async function save(form: Form, tagIds: string[], signal?: AbortSignal) {
    if (!owner || saving || !signal || signal.aborted) return;
    const price = form.visibility === "ppv" ? form.price : "";
    const priceCents = price ? Math.round(Number(price) * 100) : null;
    if (
      priceCents !== null &&
      (!/^\d+(\.\d{1,2})?$/.test(price) || priceCents < 100 || priceCents > 2147483647)
    ) {
      setNotice(
        "Enter a USD price from $1 to $21,474,836.47 with up to two decimals, or leave it empty."
      );
      return;
    }
    setSaving(true);
    setNotice("");
    try {
      const response = await fetch(endpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json", "X-Expected-User-Id": owner },
        body: JSON.stringify({
          version,
          title: form.title,
          content: form.content,
          visibility: form.visibility,
          priceCents,
          previewEnabled: form.preview_enabled,
          watermarkEnabled: form.watermark_enabled,
          tagIds,
        }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      });
      if (signal.aborted) return;
      if (response.status === 409) {
        setNotice(
          "Your saved draft changed or already exists. Copy your edits before opening the library in a new tab."
        );
        return;
      }
      if (!response.ok) throw Error();
      const draft = parseCreatorDraft((await response.json()).draft);
      if (signal.aborted) return;
      setVersion(draft.version);
      const url = new URL(window.location.href);
      url.searchParams.set("draft", draft.version);
      window.history.replaceState(null, "", url);
      setSnapshot(JSON.stringify([form, tagIds]));
    } catch {
      if (!signal.aborted)
        setNotice("Save could not be confirmed. Keep this page open and check your library.");
    } finally {
      if (!signal.aborted) setSaving(false);
    }
  }

  return { loading, unavailable, saving, notice, snapshot, save };
}

function confirmExit() {
  return window.confirm(
    "Leave this editor? Unsaved changes will be lost. Your saved text draft will stay in the library."
  );
}

export function useUnsavedPostGuard(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    function onUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    function onLink(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (
        !(link instanceof HTMLAnchorElement) ||
        link.target === "_blank" ||
        link.hasAttribute("download")
      )
        return;
      if (!confirmExit()) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    // Same-document history traversals skip beforeunload. Handle them before
    // the App Router unmounts the editor. Only restore an entry on cancellation.
    const editorUrl = window.location.href;
    const editorState = window.history.state;
    function onHistory(event: PopStateEvent) {
      if (window.location.href === editorUrl || confirmExit()) return;
      event.stopImmediatePropagation();
      window.history.pushState(editorState, "", editorUrl);
    }
    window.addEventListener("popstate", onHistory, true);
    window.addEventListener("beforeunload", onUnload);
    document.addEventListener("click", onLink, true);
    return () => {
      window.removeEventListener("popstate", onHistory, true);
      window.removeEventListener("beforeunload", onUnload);
      document.removeEventListener("click", onLink, true);
    };
  }, [dirty]);
  return dirty ? confirmExit : undefined;
}
