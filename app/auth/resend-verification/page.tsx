"use client";

import type React from "react";
import { useState } from "react";
import { Mail, ArrowLeft } from "@/lib/icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import Link from "next/link";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { AuthFrame as AuthShell } from "../AuthFrame";

const supabase = getSupabaseBrowserClient();

export default function ResendVerificationPage() {
  const [email, setEmail] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsLoading(true);

    if (!email || !email.includes("@")) {
      setError("Please enter a valid email address");
      setIsLoading(false);
      return;
    }

    try {
      const { error: resendError } = await supabase.auth.resend({
        type: "signup",
        email,
        options: {
          emailRedirectTo:
            typeof window !== "undefined" ? `${window.location.origin}/auth/verify` : undefined,
        },
      });

      if (resendError) {
        throw resendError;
      }

      setIsLoading(false);
      setSent(true);
    } catch (err: unknown) {
      console.error("[resend] Error:", err);
      const message =
        err instanceof Error ? err.message : "Failed to send verification email. Please try again.";
      setError(message);
      setIsLoading(false);
    }
  };

  if (sent) {
    return (
      <AuthShell>
        <div className="text-center">
          <div className="w-16 h-16 rounded-full bg-brand-primary-alpha-10 flex items-center justify-center mx-auto mb-6">
            <Mail className="w-8 h-8 text-wine-text" />
          </div>
          <h1 className="text-h1 text-text-primary mb-3">Check your email</h1>
          <p className="text-text-secondary mb-2">
            A verification link has been requested for{" "}
            <strong className="text-text-primary">{email}</strong>
          </p>
          <p className="text-small text-text-muted mb-6">
            If the email arrives, follow its verification link. If your link has expired, request
            another.
          </p>
          <div className="space-y-3">
            <Button variant="outline" className="w-full" onClick={() => setSent(false)}>
              Use another email or retry
            </Button>
            <p className="text-small text-text-muted">
              Use the verification link in your inbox to continue.
            </p>
            <Button asChild variant="outline" className="w-full">
              <Link href="/auth">
                <ArrowLeft className="w-4 h-4 mr-2" />
                Back to Login
              </Link>
            </Button>
          </div>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <div className="mb-6">
        <Button asChild variant="ghost" size="sm" className="-ml-3 mb-4">
          <Link href="/auth">
            <ArrowLeft className="w-4 h-4 mr-2" />
            Back
          </Link>
        </Button>
        <h1 className="text-h1 text-text-primary mb-1.5">Resend Verification Email</h1>
        <p className="text-small text-text-muted">
          Enter your email address and we&apos;ll send you a new verification link.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-5">
        {error && (
          <div role="alert" className="auth-v6-alert">
            {error}
          </div>
        )}

        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            type="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={isLoading}
            required
            autoComplete="email"
          />
        </div>

        <Button type="submit" className="w-full" loading={isLoading}>
          {isLoading ? "Sending..." : "Send Verification Email"}
        </Button>
      </form>
    </AuthShell>
  );
}
