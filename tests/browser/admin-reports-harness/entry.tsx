import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "sonner";
import ReportsPage from "@/app/admin/reports/page";
import { AuthFixture, initialIdentity, installTransport } from "./fixtures";

installTransport();
function Harness() {
  const [identity, setIdentity] = useState(initialIdentity);
  window.reportFixture.switchIdentity = () => setIdentity("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
  return (
    <main style={{ maxWidth: 1000, margin: "0 auto", padding: 16 }}>
      <p>
        Browser fixture: mocked administrator identity and API. No real Auth, RLS or persistence
        acceptance.
      </p>
      <AuthFixture.Provider value={identity}>
        <ReportsPage />
      </AuthFixture.Provider>
      <Toaster />
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Harness />);
