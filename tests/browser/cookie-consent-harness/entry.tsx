import { createRoot } from "react-dom/client";
import { AgeGate } from "@/components/age-gate";
import { AnalyticsPreferences, CookieConsent } from "@/components/cookie-consent";
import AuthPageClient from "@/app/auth/AuthPageClient";

// Real Auth presentation/gates. Auth service calls fail closed in the explicit
// boundary fixture; this verifies banner UI, not successful SDK authentication.
createRoot(document.getElementById("root")!).render(
  location.hash === "#preferences" ? (
    <AnalyticsPreferences />
  ) : (
    <>
      <AgeGate>
        <AuthPageClient initialMode="signup" />
      </AgeGate>
      <CookieConsent />
    </>
  )
);
