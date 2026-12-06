import { useState } from "react";
import { PageShell } from "@/components/page-shell";
import { createRoot } from "react-dom/client";
import { Toaster } from "@/components/ui/sonner";
import { HomeFeedClient } from "@/app/home/components/HomeFeedClient";
import { UnlockProvider } from "@/contexts/unlock-context";
import type { Post } from "@/lib/types";

const scenario = new URLSearchParams(location.search).get("scenario") || "feed";
const creator = { display_name: "Fixture Creator", is_verified: true };
const posts: Post[] = [
  {
    id: "free-post",
    creator_id: "creator-free",
    creator,
    content: "Fixture free post with a persisted like",
    visibility: "free",
    likes_count: 7,
    comments_count: 3,
    isLikedByCurrentUser: true,
    tags: ["art"],
    created_at: "2026-12-01T12:00:00Z",
  },
  {
    id: "locked-post",
    creator_id: "creator-locked",
    creator: { display_name: "Locked Creator" },
    content: "Fixture locked post without private media URLs",
    visibility: "ppv",
    price_cents: 1250,
    is_locked: true,
    tags: ["photo"],
    created_at: "2026-12-01T10:00:00Z",
  },
];

function Fixture() {
  const [userId, setUserId] = useState("fixture-fan");
  window.__homeSwitchUser = (id) => {
    window.__homeIdentity = id;
    window.dispatchEvent(new Event("fixture-identity"));
    setUserId(id);
  };
  return (
    <UnlockProvider>
      {scenario === "navigation" ? (
        <PageShell
          theme="neutral"
          notificationCount={3}
          user={{ username: "Fixture Fan", role: "fan" }}
        >
          <p>Navigation fixture with unread notifications</p>
        </PageShell>
      ) : (
        <HomeFeedClient
          initialPosts={scenario === "empty" || scenario === "error" ? [] : posts}
          initialUnlockedStates={new Map([["free-post", true]])}
          feedUnavailable={scenario === "error"}
          currentUser={{ id: userId, email: "fixture@example.invalid", role: "fan" }}
        />
      )}
      <Toaster richColors position="top-center" />
    </UnlockProvider>
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);
