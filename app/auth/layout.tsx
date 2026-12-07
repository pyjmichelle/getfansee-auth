import type React from "react";
import "./auth-v6.css";
import type { Metadata } from "next";

// Auth pages should not be indexed by search engines
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
