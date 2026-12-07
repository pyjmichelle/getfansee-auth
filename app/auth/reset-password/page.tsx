"use client";

import type React from "react";
import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Eye, EyeOff, Shield } from "@/lib/icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { AuthFrame as AuthShell } from "../AuthFrame";

const supabase = getSupabaseBrowserClient();

export default function ResetPasswordPage() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [invalidLink, setInvalidLink] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    const { data: listener } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") {
        setIsReady(true);
      }
    });

    supabase.auth.getSession().then(({ data }) => {
      if (data.session) {
        setIsReady(true);
      }
    });

    const timeout = setTimeout(() => {
      if (!isReady) {
        setInvalidLink(true);
        setError(
          "Unable to verify your reset link. It may have expired. Please request a new password reset."
        );
        setIsReady(true);
      }
    }, 10000);

    return () => {
      listener.subscription.unsubscribe();
      clearTimeout(timeout);
    };
  }, [isReady]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (password.length < 8) {
      setError("Password must be at least 8 characters");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }

    setIsLoading(true);
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) throw updateError;

      setSuccess(true);
      setTimeout(() => router.push("/auth"), 2500);
    } catch (err: unknown) {
      console.error("[reset-password] Error:", err);
      const message =
        err instanceof Error ? err.message : "Failed to reset password. Please try again.";
      setError(message);
    } finally {
      setIsLoading(false);
    }
  };

  if (success) {
    return (
      <AuthShell>
        <div className="text-center">
          <div className="w-16 h-16 rounded-full bg-success/10 flex items-center justify-center mx-auto mb-6">
            <Shield className="w-8 h-8 text-success" />
          </div>
          <h1 className="text-h1 text-text-primary mb-3">Password updated!</h1>
          <p className="text-text-secondary">
            Your password has been reset successfully. Redirecting you to login...
          </p>
        </div>
      </AuthShell>
    );
  }

  if (!isReady) {
    return (
      <AuthShell>
        <p className="text-text-secondary text-center">Verifying your reset link...</p>
      </AuthShell>
    );
  }

  if (invalidLink) {
    return (
      <AuthShell>
        <h1 className="mb-3">Request a new reset link</h1>
        <p role="alert" className="mb-6">
          {error}
        </p>
        <Button asChild className="w-full">
          <Link href="/auth/forgot-password">Send a new reset link</Link>
        </Button>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <div className="mb-6">
        <h1 className="text-h1 text-text-primary mb-1.5">Set a new password</h1>
        <p className="text-small text-text-muted">Choose a strong password for your account.</p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-5">
        {error && (
          <div role="alert" className="auth-v6-alert">
            {error}
          </div>
        )}

        <div className="space-y-2">
          <Label htmlFor="password">New Password</Label>
          <div className="relative">
            <Input
              id="password"
              type={showPassword ? "text" : "password"}
              placeholder="At least 8 characters"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="pr-10"
              disabled={isLoading}
              required
              autoComplete="new-password"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="auth-v6-password-toggle"
              aria-pressed={showPassword}
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="confirm-password">Confirm New Password</Label>
          <Input
            id="confirm-password"
            type={showPassword ? "text" : "password"}
            placeholder="Repeat your password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            disabled={isLoading}
            required
            autoComplete="new-password"
          />
        </div>

        <Button type="submit" className="w-full" loading={isLoading}>
          {isLoading ? "Updating..." : "Update Password"}
        </Button>
      </form>
    </AuthShell>
  );
}
