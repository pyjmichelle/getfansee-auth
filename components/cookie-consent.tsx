"use client";

import { useState, useEffect, useRef, useId } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { X } from "@/lib/icons";
import styles from "./cookie-consent.module.css";

import { saveCookieConsent, useCookieConsent } from "@/lib/cookie-consent";
const AGE_VERIFIED_KEY = "getfansee_age_verified";

export function AnalyticsPreferences() {
  const consent = useCookieConsent();
  const accepted = consent === "accepted";
  const unavailable = consent === "unavailable";
  return (
    <div className="mt-4 space-y-3">
      <p role="status">
        {consent === "unavailable"
          ? "Your choice could not be saved. Analytics are off in this tab. Check your browser storage settings and try again."
          : accepted
            ? "Optional analytics allowed."
            : "Optional analytics off."}
      </p>
      <Button
        type="button"
        size="lg"
        variant="secondary"
        onClick={() => saveCookieConsent(accepted || unavailable ? "declined" : "accepted")}
      >
        {unavailable
          ? "Retry keeping analytics off"
          : accepted
            ? "Withdraw consent"
            : "Allow analytics"}
      </Button>
    </div>
  );
}

export function CookieConsent() {
  const consentState = useCookieConsent();
  const [ageVerified, setAgeVerified] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const [panelHeight, setPanelHeight] = useState(0);
  const descriptionId = useId();
  const unavailable = consentState === "unavailable";
  const visible = ageVerified && (consentState === null || unavailable);

  useEffect(() => {
    try {
      setAgeVerified(localStorage.getItem(AGE_VERIFIED_KEY) === "true");
    } catch {
      // Keep the banner hidden until the age gate confirms in this tab.
    }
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

  const handleAccept = () => saveCookieConsent("accepted");
  const handleDecline = () => saveCookieConsent("declined");

  if (!visible) return null;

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
          We use essential cookies. Allow PostHog to count page views and actions? You can change
          your choice in section 8 of our{" "}
          <Link href="/privacy" className={styles.policy}>
            Privacy Policy
          </Link>
          .
        </p>
        {unavailable && (
          <p role="alert" className={styles.description}>
            We couldn’t save your choice. Analytics are off in this tab. Check your browser storage
            settings and choose again.
          </p>
        )}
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
