"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useCookieConsent } from "@/lib/cookie-consent";
import { captureEvent } from "@/lib/posthog";

export function PostHogProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const consent = useCookieConsent();

  useEffect(() => {
    // Count navigation without transmitting callback URLs or dynamic path segments.
    if (consent === "accepted" && pathname) captureEvent("$pageview");
  }, [pathname, consent]);

  return <>{children}</>;
}
