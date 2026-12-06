import { useCallback, useState } from "react";
import { createRoot } from "react-dom/client";
import { KycStatusCard } from "@/components/kyc/kyc-status-card";
import CreatorOnboardingPage from "@/app/creator/onboarding/page";
import { Toaster } from "@/components/ui/sonner";
import { AuthFixture, installTransport, ownerB } from "./boundaries";

installTransport();
function Harness() {
  const [identity, setIdentity] = useState(window.kycFixture.identity);
  window.kycFixture.switchOwner = (role = "fan") => {
    const next = { id: ownerB, role };
    window.kycFixture.identity = next;
    setIdentity(next);
  };
  const onStatusChange = useCallback(
    (status: string) => {
      window.kycFixture.callbacks.push({ owner: identity.id, status });
    },
    [identity.id]
  );
  return (
    <>
      <AuthFixture.Provider value={identity}>
        {window.kycConfig.onboarding ? (
          <CreatorOnboardingPage />
        ) : (
          <KycStatusCard approvedHref="/creator/studio" onStatusChange={onStatusChange} />
        )}
      </AuthFixture.Provider>
      <Toaster richColors position="top-center" />
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Harness />);
