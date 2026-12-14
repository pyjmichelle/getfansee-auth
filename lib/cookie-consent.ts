"use client";

import { useSyncExternalStore } from "react";

const key = "getfansee_cookie_consent";
const changed = "gfs:cookie-consent";
type Choice = "accepted" | "declined";
let writeFailed = false;

export function getCookieConsent(): Choice | "unavailable" | null {
  if (typeof window === "undefined") return null;
  if (writeFailed) return "unavailable";
  try {
    const value = localStorage.getItem(key);
    return value === "accepted" || value === "declined" ? value : null;
  } catch {
    return "unavailable";
  }
}

export function saveCookieConsent(choice: Choice) {
  try {
    localStorage.setItem(key, choice);
    writeFailed = false;
  } catch {
    // A failed withdrawal must never leave an older opt-in active in this tab.
    writeFailed = true;
    try {
      localStorage.removeItem(key);
    } catch {
      // Storage is inaccessible. Surface the persistence failure to the user.
    }
  }
  window.dispatchEvent(new Event(changed));
}

export function subscribeConsent(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === key || event.key === null) onChange();
  };
  window.addEventListener(changed, onChange);
  window.addEventListener("storage", onStorage);
  window.addEventListener("pageshow", onChange);
  return () => {
    window.removeEventListener(changed, onChange);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("pageshow", onChange);
  };
}

export function useCookieConsent() {
  return useSyncExternalStore(subscribeConsent, getCookieConsent, () => null);
}
