import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Toaster, toast } from "sonner";
import { MultiMediaUpload } from "@/components/multi-media-upload";
import { MediaAsset, MediaDisplay } from "@/components/media-display";
import type { MediaFile } from "@/lib/media-contract";
import type { Post } from "@/lib/types";
import { Button } from "@/components/ui/button";

const scenario = new URLSearchParams(location.search).get("scenario") || "upload";
const gateway = "/api/media/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const post = {
  id: "fixture-post",
  visibility: "ppv",
  price_cents: 100,
  media: [{ id: "fixture-media", media_url: gateway, media_type: "image" }],
} as Post;

function Harness() {
  const [files, setFiles] = useState<MediaFile[]>([]);
  const [busy, setBusy] = useState(false);
  const [callbacks, setCallbacks] = useState(0);
  const [unlocks, setUnlocks] = useState(0);
  const [assetSource, setAssetSource] = useState(gateway);
  return (
    <main style={{ maxWidth: 900, margin: "0 auto", padding: 20 }}>
      <h1>Browser component test — API + SDK transport fixtures</h1>
      <p>No session, real Storage, persistence, or complete page acceptance.</p>
      <section aria-label="Product components">
        {scenario === "upload" ? (
          <MultiMediaUpload
            files={files}
            onUploadComplete={(next) => {
              setFiles(next);
              setCallbacks((value) => value + 1);
            }}
            onUploadStateChange={setBusy}
            onUploadError={(message) => toast.error(message)}
          />
        ) : scenario === "gateway" ? (
          <MediaAsset src={gateway} type="image" alt="Synthetic gateway PNG" />
        ) : scenario === "switch" ? (
          <>
            <MediaAsset
              src={assetSource}
              type="image"
              alt="Changing gateway PNG"
              interactive={false}
            />
            <Button
              className="min-h-[44px]"
              onClick={() => setAssetSource("/api/media/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb")}
            >
              Change media source
            </Button>
          </>
        ) : scenario === "locked" ? (
          <MediaDisplay
            post={post}
            canView={false}
            isCreator={false}
            onUnlock={() => setUnlocks((value) => value + 1)}
          />
        ) : (
          <>
            <MediaDisplay post={{ ...post, media: [] }} canView isCreator={false} />
            <MediaAsset
              src="https://legacy.invalid/example.jpg?token=synthetic"
              type="image"
              alt="Legacy fixture"
            />
          </>
        )}
      </section>
      <output
        data-testid="parent-state"
        style={{ display: "block", overflowWrap: "anywhere", marginTop: 24 }}
      >
        {JSON.stringify({ files, busy, callbacks, unlocks })}
      </output>
      <Toaster />
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Harness />);
