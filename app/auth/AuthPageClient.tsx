"use client";

import type React from "react";
import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Checkbox } from "@/components/ui/checkbox";
import { ensureProfile, signInWithGoogle, signUpWithEmail } from "@/lib/auth";
import { captureReferralFromUrl } from "@/lib/referral";
import { Analytics } from "@/lib/analytics";
import { AlertCircle, Eye, EyeOff, Sparkles } from "@/lib/icons";
import { AuthFrame } from "./AuthFrame";

type AuthPageClientProps = {
  initialMode?: "login" | "signup";
  isInvited?: boolean;
  refName?: string;
  /** Deep-link target from middleware's `?redirect=`; falls back to /home. */
  redirectTo?: string;
};

/**
 * Only ever navigate to a same-origin, relative path — `redirectTo` is
 * attacker-controlled query-string input echoed back into a client-side
 * navigation, so reject anything that isn't a plain in-app path (blocks
 * protocol-relative `//evil.com`, absolute URLs, and redirect-back-to-/auth
 * loops).
 */
function sanitizeRedirectTarget(path: string | undefined): string {
  if (!path || !path.startsWith("/") || path.startsWith("//")) return "/home";
  if (path.startsWith("/auth")) return "/home";
  return path;
}

/**
 * Navigate after a successful sign-in/sign-up.
 *
 * `router.refresh()` immediately followed by `router.push()` is a known race
 * in the App Router: `refresh()` only *schedules* a server re-fetch to
 * invalidate the client router cache, it doesn't block until that lands. If
 * `push()` runs in the same tick, it can navigate using the STALE cached
 * root layout — which still holds the pre-login `initialAuth` — so `/home`
 * briefly (or, depending on cache timing, not-so-briefly) renders as if
 * logged out, and NavHeader/redirect guards on the destination page can
 * bounce the user right back to /auth even though sign-in succeeded.
 *
 * A full navigation sidesteps the client router cache entirely: the browser
 * requests `target` fresh, the server reads the just-set auth cookie, and
 * every layout down the tree renders with correct auth state on the very
 * first paint. Auth transitions are infrequent enough that losing the SPA
 * transition here is the right trade for eliminating this whole race class.
 */
function navigateAfterAuth(target: string) {
  window.location.href = target;
}

const devLog = (...args: unknown[]) => {
  if (process.env.NODE_ENV === "development") {
    console.warn(...args);
  }
};

const getErrorMessage = (error: unknown, fallback = "Internal server error") =>
  error instanceof Error ? error.message : fallback;

export default function AuthPageClient({
  initialMode = "login",
  isInvited = false,
  refName,
  redirectTo,
}: AuthPageClientProps) {
  const supabase = getSupabaseBrowserClient();
  const isTestMode = process.env.NEXT_PUBLIC_TEST_MODE === "true";
  const postAuthTarget = sanitizeRedirectTarget(redirectTo);

  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [signupEmail, setSignupEmail] = useState("");
  const [signupPassword, setSignupPassword] = useState("");
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  // If arriving via a referral invite, default to the signup tab
  const [activeTab, setActiveTab] = useState<"login" | "signup">(
    isInvited ? "signup" : initialMode
  );
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [showSignupPassword, setShowSignupPassword] = useState(false);

  const resetAuthState = useCallback(() => {
    setError(null);
    setInfo(null);
    setLoginEmail("");
    setLoginPassword("");
    setSignupEmail("");
    setSignupPassword("");
    setAgeConfirmed(false);
    setShowLoginPassword(false);
    setShowSignupPassword(false);
  }, []);

  useEffect(() => {
    setActiveTab(initialMode);
    resetAuthState();
  }, [initialMode, resetAuthState]);

  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("mode", activeTab);
      window.history.replaceState(null, "", url.toString());
    } catch (err) {
      devLog("[auth] Failed to sync tab mode to URL", err);
    }
  }, [activeTab]);

  const handleTabChange = (value: string) => {
    if (value === "login" || value === "signup") {
      setActiveTab(value);
      setError(null);
      setInfo(null);
    }
  };

  useEffect(() => {
    captureReferralFromUrl();
  }, []);

  const validateEmailPassword = (email: string, password: string) => {
    if (!email || !password) {
      return "All fields are required";
    }
    if (!email.includes("@") || !email.includes(".")) {
      return "Please enter a valid email address";
    }
    if (password.length < 8) {
      return "Password must be at least 8 characters long";
    }
    return null;
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setIsLoading(true);

    const validationError = validateEmailPassword(loginEmail, loginPassword);
    if (validationError) {
      setError(validationError);
      setIsLoading(false);
      return;
    }

    try {
      devLog("[auth] Starting login for:", loginEmail);
      const { data, error: signInError } = await supabase.auth.signInWithPassword({
        email: loginEmail,
        password: loginPassword,
      });

      if (signInError) {
        devLog("[auth] Sign-in error:", signInError);
        setError(signInError.message);
        setIsLoading(false);
        return;
      }

      if (!data.user) {
        devLog("[auth] No user returned from sign-in");
        setError("Login failed: no user returned");
        setIsLoading(false);
        return;
      }

      if (!data.session) {
        setError("Login failed: missing session");
        setIsLoading(false);
        return;
      }

      // The @supabase/ssr browser client has already persisted the session to
      // the standard auth cookie — no manual cookie sync needed.
      devLog("[auth] Sign-in successful, user ID:", data.user.id);
      void ensureProfile().catch((err) => {
        console.warn("[auth] ensureProfile failed:", err);
      });

      Analytics.identify(data.user.id);
      Analytics.userLoggedIn("email");

      devLog("[auth] Navigating to", postAuthTarget);
      navigateAfterAuth(postAuthTarget);
    } catch (err) {
      devLog("[auth] Login error:", err);
      console.error("[auth] Full error stack:", err);
      setError(getErrorMessage(err, "Login failed. Please try again."));
      setIsLoading(false);
    }
  };

  const handleSignupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setIsLoading(true);

    if (!ageConfirmed) {
      setError("You must confirm you are 18 or older");
      setIsLoading(false);
      return;
    }

    const validationError = validateEmailPassword(signupEmail, signupPassword);
    if (validationError) {
      setError(validationError);
      setIsLoading(false);
      return;
    }

    try {
      const result = await signUpWithEmail(signupEmail, signupPassword);
      if (!result.success) {
        setError(result.error || "Signup failed");
        setIsLoading(false);
        return;
      }

      const supabaseClient = getSupabaseBrowserClient();
      const { data: sessionData } = await supabaseClient.auth.getSession();

      if (sessionData?.session) {
        devLog("[auth] Signup successful with session, redirecting...");

        void ensureProfile().catch((err) => {
          console.warn("[auth] ensureProfile failed:", err);
        });

        navigateAfterAuth(postAuthTarget);
        return;
      }

      devLog("[auth] No session after signup, attempting auto-login...");
      const { data: loginData, error: loginError } = await supabaseClient.auth.signInWithPassword({
        email: signupEmail,
        password: signupPassword,
      });

      if (loginError || !loginData.session) {
        devLog("[auth] Auto-login failed:", loginError?.message);
        setInfo("Registration successful! Please check your email to verify your account.");
        setIsLoading(false);
        return;
      }

      devLog("[auth] Auto-login successful, redirecting...");
      Analytics.identify(loginData.session.user.id);
      Analytics.userRegistered("email");

      void ensureProfile().catch((err) => {
        console.warn("[auth] ensureProfile failed:", err);
      });

      navigateAfterAuth(postAuthTarget);
    } catch (err) {
      setError(getErrorMessage(err));
      setIsLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setInfo(null);
    setIsLoading(true);

    try {
      const result = await signInWithGoogle();
      if (!result.success) {
        setError(result.error || "Unable to sign in with Google. Please try again.");
        setIsLoading(false);
      }
    } catch (err) {
      setError(getErrorMessage(err));
      setIsLoading(false);
    }
  };

  return (
    <AuthFrame>
      {/* Heading */}
      <div className="mb-6">
        <h1 className="text-h1 text-[var(--text-primary)] mb-1.5">
          {activeTab === "login" ? "Welcome back" : "Let’s get started"}
        </h1>
        <p className="text-[0.875rem] text-[var(--text-muted)]">
          {activeTab === "login"
            ? "Log in to your GetFanSee account."
            : "Create your account with your email."}
        </p>
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={handleTabChange} className="w-full">
        <TabsList className="w-full mb-5">
          <TabsTrigger value="login" data-testid="auth-tab-login" className="flex-1">
            Sign In
          </TabsTrigger>
          <TabsTrigger value="signup" data-testid="auth-tab-signup" className="flex-1">
            Create Account
          </TabsTrigger>
        </TabsList>

        {/* Alerts */}
        {error && (
          <div
            data-testid="auth-error"
            className="flex items-start gap-2 mb-4 p-3 rounded-[var(--radius-md)] bg-[var(--error)]/8 border border-[var(--error)]/25"
            role="alert"
          >
            <AlertCircle className="size-[0.875rem] text-[var(--error)] shrink-0 mt-0.5" />
            <p className="text-[0.75rem] text-[var(--error)]">{error}</p>
          </div>
        )}
        {info && (
          <div
            data-testid="auth-info"
            className="mb-4 p-3 rounded-[var(--radius-md)] bg-[var(--success)]/8 border border-[var(--success)]/25"
            role="status"
          >
            <p className="text-[0.75rem] text-[var(--success)]">{info}</p>
          </div>
        )}

        {/* ── Sign In Tab ── */}
        <TabsContent value="login">
          <form onSubmit={handleLoginSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="login-email">Email</Label>
              <Input
                id="login-email"
                type="email"
                placeholder="you@example.com"
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                disabled={isLoading}
                required
                autoComplete="email"
                data-testid="auth-email"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="login-password">Password</Label>
              <div className="relative">
                <Input
                  id="login-password"
                  type={showLoginPassword ? "text" : "password"}
                  placeholder="Enter your password"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  disabled={isLoading}
                  required
                  autoComplete="current-password"
                  data-testid="auth-password"
                  className="pr-10"
                />
                <button
                  type="button"
                  className="auth-v6-password-toggle"
                  onClick={() => setShowLoginPassword(!showLoginPassword)}
                  aria-pressed={showLoginPassword}
                  aria-label={showLoginPassword ? "Hide password" : "Show password"}
                >
                  {showLoginPassword ? (
                    <EyeOff className="size-[14px]" />
                  ) : (
                    <Eye className="size-[14px]" />
                  )}
                </button>
              </div>
            </div>

            <div className="auth-v6-forgot">
              <Link
                href="/auth/forgot-password"
                className="text-[0.75rem] text-wine-text hover:text-[var(--wine-hover)] transition-colors"
              >
                Forgot password?
              </Link>
            </div>

            <Button
              type="submit"
              variant="default"
              size="lg"
              className="w-full"
              disabled={isLoading}
              loading={isLoading}
              data-testid="auth-submit"
            >
              Sign In
            </Button>
          </form>
        </TabsContent>

        {/* ── Sign Up Tab ── */}
        <TabsContent value="signup">
          {/* InvitedBanner — shown when user arrives via a referral link */}
          {isInvited && (
            <div className="mb-4 rounded-[var(--radius-lg)] border border-[var(--wine)]/25 bg-[var(--wine-tint)] px-4 py-3">
              <div className="flex items-center gap-2.5">
                <Sparkles size={16} className="text-wine-text shrink-0" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="text-small font-semibold text-text-primary">
                    {refName ? `Invited by ${refName}` : "You were invited"}
                  </p>
                  <p className="text-tiny text-text-secondary mt-0.5">
                    Create exclusive content and earn on your terms.{" "}
                    <a
                      href="/privacy"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-text-tertiary underline underline-offset-2"
                    >
                      Privacy Policy
                    </a>
                  </p>
                </div>
              </div>
            </div>
          )}

          <form onSubmit={handleSignupSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="signup-email">Email</Label>
              <Input
                id="signup-email"
                type="email"
                placeholder="you@example.com"
                value={signupEmail}
                onChange={(e) => setSignupEmail(e.target.value)}
                disabled={isLoading}
                required
                autoComplete="email"
                data-testid="auth-email"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="signup-password">Password</Label>
              <div className="relative">
                <Input
                  id="signup-password"
                  type={showSignupPassword ? "text" : "password"}
                  placeholder="At least 8 characters"
                  value={signupPassword}
                  onChange={(e) => setSignupPassword(e.target.value)}
                  disabled={isLoading}
                  required
                  autoComplete="new-password"
                  data-testid="auth-password"
                  className="pr-10"
                />
                <button
                  type="button"
                  className="auth-v6-password-toggle"
                  onClick={() => setShowSignupPassword(!showSignupPassword)}
                  aria-pressed={showSignupPassword}
                  aria-label={showSignupPassword ? "Hide password" : "Show password"}
                >
                  {showSignupPassword ? (
                    <EyeOff className="size-[14px]" />
                  ) : (
                    <Eye className="size-[14px]" />
                  )}
                </button>
              </div>
            </div>

            <div className="auth-v6-age">
              <Checkbox
                id="age-confirm"
                checked={ageConfirmed}
                onCheckedChange={(checked) => setAgeConfirmed(checked === true)}
                disabled={isLoading}
                data-testid="auth-age-checkbox"
                className="auth-v6-checkbox"
              />
              <label
                htmlFor="age-confirm"
                className="text-tiny text-text-muted leading-relaxed cursor-pointer"
              >
                I confirm I am 18 years or older and agree to the{" "}
                <Link href="/terms" className="text-wine-text hover:underline">
                  Terms of Service
                </Link>{" "}
                and{" "}
                <Link href="/privacy" className="text-wine-text hover:underline">
                  Privacy Policy
                </Link>
              </label>
            </div>

            {!ageConfirmed && (
              <p className="text-tiny text-text-muted" data-testid="auth-age-hint">
                You must confirm you are 18+ to create an account.
              </p>
            )}

            <Button
              type="submit"
              variant="default"
              size="lg"
              className="w-full"
              disabled={isLoading || !ageConfirmed}
              loading={isLoading}
              data-testid="auth-submit"
            >
              Create Account
            </Button>
          </form>
        </TabsContent>
      </Tabs>
      {!isTestMode && (
        <div className="auth-v6-oauth">
          <p>or continue with</p>
          <Button
            type="button"
            variant="outline"
            className="w-full"
            onClick={handleGoogleSignIn}
            disabled={isLoading}
            data-testid={`auth-google-button-${activeTab}`}
          >
            Continue with Google
          </Button>
        </div>
      )}
    </AuthFrame>
  );
}
