import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "@/components/ui/sonner";
import ProfilePage from "@/app/me/page";
import { AuthFixture, initialIdentity, secondIdentity, installTransport } from "./fixtures";

installTransport();
function Harness() {
  const [identity, setIdentity] = useState(initialIdentity);
  window.profileFixture.switchIdentity = () => {
    window.profileFixture.identity = secondIdentity;
    setIdentity(secondIdentity);
  };
  return (
    <>
      <AuthFixture.Provider value={identity}>
        <ProfilePage />
      </AuthFixture.Provider>
      <Toaster richColors position="top-center" />
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Harness />);
