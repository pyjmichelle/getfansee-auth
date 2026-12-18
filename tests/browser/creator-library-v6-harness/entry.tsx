import { useState } from "react";
import { createRoot } from "react-dom/client";
import Editor from "@/app/creator/new-post/page";
import Receipt from "@/app/creator/studio/post/success/PublishSuccessPageClient";
import CreatorPostListPage from "@/app/creator/studio/post/list/page";
import { AuthFixture, identities, installTransport } from "./fixtures";
installTransport();
function Harness() {
  const [epoch, setEpoch] = useState(0);
  window.libraryFixture.remount = () => setEpoch((current) => current + 1);
  const [identity, setIdentity] = useState<keyof typeof identities>(
    window.libraryConfig?.identity || "creator"
  );
  window.libraryFixture.switchIdentity = (identity) => {
    window.libraryFixture.owner = identities[identity].user?.id || "";
    setIdentity(identity);
  };
  return (
    <AuthFixture.Provider value={identities[identity]}>
      {window.libraryConfig?.editor ? (
        <Editor key={epoch} />
      ) : window.libraryConfig?.receipt ? (
        <Receipt postId={identities.second.user.id} />
      ) : (
        <CreatorPostListPage />
      )}
    </AuthFixture.Provider>
  );
}
createRoot(document.getElementById("root")!).render(<Harness />);
