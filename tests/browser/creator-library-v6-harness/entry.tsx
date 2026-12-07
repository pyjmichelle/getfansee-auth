import { useState } from "react";
import { createRoot } from "react-dom/client";
import CreatorPostListPage from "@/app/creator/studio/post/list/page";
import { AuthFixture, identities, installTransport } from "./fixtures";
installTransport();
function Harness() {
  const [identity, setIdentity] = useState<keyof typeof identities>(
    window.libraryConfig?.identity || "creator"
  );
  window.libraryFixture.switchIdentity = (identity) => {
    window.libraryFixture.owner = identities[identity].user?.id || "";
    setIdentity(identity);
  };
  return (
    <AuthFixture.Provider value={identities[identity]}>
      <CreatorPostListPage />
    </AuthFixture.Provider>
  );
}
createRoot(document.getElementById("root")!).render(<Harness />);
