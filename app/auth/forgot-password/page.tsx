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

export default function ForgotPasswordPage() {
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
      const siteUrl =
        process.env.NEXT_PUBLIC_SITE_URL ||
        process.env.NEXT_PUBLIC_BASE_URL ||
        (typeof window !== "undefined" ? window.location.origin : undefined);
      const redirectTo = siteUrl ? `${siteUrl}/auth/reset-password` : undefined;

      const { error: resetError } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo,
      });

      if (resetError) {
        throw resetError;
      }

      setSent(true);
    } catch (err: unknown) {
      console.error("[forgot-password] Error:", err);
      const message =
        err instanceof Error ? err.message : "Failed to send reset email. Please try again.";
      setError(message);
    } finally {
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
            If an account exists, a reset link has been requested for{" "}
            <strong className="text-text-primary">{email}</strong>
          </p>
          <p className="text-small text-text-muted mb-6">
            Follow the reset link in your email. If it has expired, request a new one.
          </p>
          <div className="space-y-3">
            <Button variant="outline" className="w-full" onClick={() => setSent(false)}>
              Use another email or retry
            </Button>
            {email.toLowerCase().endsWith("@gmail.com") && (
              <Button
                onClick={() => {
                  window.open("https://mail.google.com", "_blank");
                }}
                className="w-full"
              >
                Open Gmail
              </Button>
            )}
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
        <h1 className="text-h1 text-text-primary mb-1.5">Reset your password</h1>
        <p className="text-small text-text-muted">
          Enter your email address and we&apos;ll send you a link to reset your password.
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
          {isLoading ? "Sending..." : "Send Reset Link"}
        </Button>
      </form>
    </AuthShell>
  );
}
