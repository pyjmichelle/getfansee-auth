"use client";

import { useState, useEffect, useRef, useId } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { X } from "@/lib/icons";
import styles from "./cookie-consent.module.css";

const COOKIE_CONSENT_KEY = "getfansee_cookie_consent";
const AGE_VERIFIED_KEY = "getfansee_age_verified";

type ConsentState = "accepted" | "declined" | null;

export function CookieConsent() {
  const [consentState, setConsentState] = useState<ConsentState | "loading">("loading");
  const [ageVerified, setAgeVerified] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const [panelHeight, setPanelHeight] = useState(0);
  const descriptionId = useId();
  const visible = consentState === null && ageVerified;

  useEffect(() => {
    const stored = localStorage.getItem(COOKIE_CONSENT_KEY) as ConsentState | null;
    setConsentState(stored);
    setAgeVerified(localStorage.getItem(AGE_VERIFIED_KEY) === "true");

    // AgeGate dispatches this on confirm — storage events don't fire in the
    // same tab that wrote them, so we can't rely on the `storage` event here.
    // Sequencing gate: never stack this banner on top of the age gate (F-003).
    const onAgeVerified = () => setAgeVerified(true);
    window.addEventListener("gfs:age-verified", onAgeVerified);
    return () => window.removeEventListener("gfs:age-verified", onAgeVerified);
  }, []);

  useEffect(() => {
    if (!visible || !panelRef.current) return;
    const panel = panelRef.current;
    const measure = () => setPanelHeight(panel.getBoundingClientRect().height);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [visible]);

  const handleAccept = () => {
    localStorage.setItem(COOKIE_CONSENT_KEY, "accepted");
    setConsentState("accepted");
  };

  const handleDecline = () => {
    localStorage.setItem(COOKIE_CONSENT_KEY, "declined");
    setConsentState("declined");
  };

  // Don't show banner until we've checked localStorage (avoids flash), until
  // the visitor has already made a choice, or before the age gate clears.
  if (consentState === "loading" || consentState !== null || !ageVerified) {
    return null;
  }

  return (
    <>
      {/* Local flow space lets the page's last controls scroll above this
          nonmodal banner. It disappears with the banner; no body styles change. */}
      <div aria-hidden="true" className={styles.space} style={{ height: panelHeight }} />
      <div
        ref={panelRef}
        role="dialog"
        aria-label="Cookie consent"
        aria-describedby={descriptionId}
        aria-modal="false"
        aria-live="polite"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            handleDecline();
          }
        }}
        className={styles.panel}
      >
        <div className={styles.heading}>
          <h2>Cookie Preferences</h2>
          <button
            type="button"
            onClick={handleDecline}
            className={styles.close}
            aria-label="Decline cookies and close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <p id={descriptionId} className={styles.description}>
          We use cookies and analytics to improve your experience and understand how you use our
          site. See our{" "}
          <Link href="/privacy" className={styles.policy}>
            Privacy Policy
          </Link>{" "}
          for details.
        </p>
        <div className={styles.actions}>
          <Button onClick={handleAccept} size="sm">
            Accept All
          </Button>
          <Button onClick={handleDecline} size="sm" variant="outline">
            Decline
          </Button>
        </div>
      </div>
    </>
  );
}

/**
 * Returns the current cookie consent state from localStorage.
 * Can be used to gate analytics initialisation.
 */
export function getCookieConsent(): ConsentState {
  if (typeof window === "undefined") return null;
  return (localStorage.getItem(COOKIE_CONSENT_KEY) as ConsentState) ?? null;
}
