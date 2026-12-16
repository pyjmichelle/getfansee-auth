"use client";

import { useState, useEffect, useRef, useLayoutEffect } from "react";
import { useRouter } from "next/navigation";
import { PageShell } from "@/components/page-shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { KycStatusCard } from "@/components/kyc/kyc-status-card";
import { useAuth } from "@/contexts/auth-context";
import { toast } from "sonner";
import { LoadingState } from "@/components/loading-state";
import { DEFAULT_AVATAR_CREATOR, PLACEHOLDER_GENERIC } from "@/lib/image-fallbacks";

export default function CreatorOnboardingPage() {
  const router = useRouter();
  const auth = useAuth();
  const [isLoading, setIsLoading] = useState(true);
  const [profileReadAttempt, setProfileReadAttempt] = useState(0);
  const [loadedOwner, setLoadedOwner] = useState<string | null>(null);
  const ownerId = auth.authenticated ? (auth.user?.id ?? null) : null;
  const ownerRef = useRef(ownerId);
  useLayoutEffect(() => {
    ownerRef.current = ownerId;
    return () => {
      ownerRef.current = null;
    };
  }, [ownerId]);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [profile, setProfile] = useState<{
    id?: string;
    role: string;
    display_name?: string;
    bio?: string;
    avatar_url?: string;
  } | null>(null);

  const [formData, setFormData] = useState({
    display_name: "",
    bio: "",
    avatar_url: "",
  });
  const [currentStep, setCurrentStep] = useState<"profile" | "kyc">("profile");

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setIsLoading(true);
    setProfile(null);
    setFormData({ display_name: "", bio: "", avatar_url: "" });
    setError(null);
    setIsSaving(false);
    setCurrentStep("profile");
    const loadProfile = async () => {
      try {
        if (!auth.authenticated || !auth.user) {
          router.push("/auth");
          return;
        }

        const profileResponse = await fetch("/api/profile", { signal: controller.signal });
        if (!profileResponse.ok) throw new Error("Profile read failed");
        const profileData = (await profileResponse.json()).profile;
        if (!active) return;
        if (!profileData || profileData.id !== ownerId) throw new Error("Profile owner mismatch");
        setProfile(profileData);
        setFormData({
          display_name: profileData.display_name || "",
          bio: profileData.bio || "",
          avatar_url: profileData.avatar_url || "",
        });

        // Check if KYC is already in progress or completed
        const kycResponse = await fetch("/api/kyc/status", { signal: controller.signal });
        if (kycResponse.ok) {
          const kycData = await kycResponse.json();
          if (active && kycData.status && kycData.status !== "not_started") {
            setCurrentStep("kyc");
          }
        }
      } catch (err) {
        if (!active) return;
        console.error("[onboarding] loadProfile error", err);
        setError("Failed to load profile");
      } finally {
        if (active) {
          setLoadedOwner(ownerId);
          setIsLoading(false);
        }
      }
    };

    void loadProfile();
    return () => {
      active = false;
      controller.abort();
    };
  }, [router, ownerId, auth.authenticated, auth.user, profileReadAttempt]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const submittingOwner = ownerId;
    if (!submittingOwner || profile?.id !== submittingOwner) {
      setError("User not logged in");
      return;
    }

    if (!formData.display_name.trim()) {
      setError("Display name is required");
      return;
    }

    try {
      setIsSaving(true);
      setError(null);

      // 通过 API 更新 profile
      const updateResponse = await fetch("/api/profile/update", {
        method: "PUT",
        headers: { "Content-Type": "application/json", "X-Expected-User-Id": submittingOwner },
        body: JSON.stringify({
          display_name: formData.display_name.trim(),
          bio: formData.bio.trim() || undefined,
          avatar_url: formData.avatar_url.trim() || undefined,
        }),
      });

      if (ownerRef.current !== submittingOwner) return;
      if (!updateResponse.ok) {
        setError("Update failed. Please try again");
        return;
      }

      const updateData = await updateResponse.json();
      if (ownerRef.current !== submittingOwner) return;
      if (updateData.success) {
        toast.success("Profile updated successfully");
        // 重新加载 profile 以获取最新数据（包括 age_verified）
        const profileResponse = await fetch("/api/profile");
        if (ownerRef.current !== submittingOwner) return;
        if (profileResponse.ok) {
          const profileData = (await profileResponse.json()).profile;
          if (ownerRef.current !== submittingOwner) return;
          if (profileData?.id === submittingOwner) {
            setProfile(profileData);
            // 如果用户还未完成 KYC，进入 KYC 步骤
            interface ProfileData {
              age_verified?: boolean;
              [key: string]: unknown;
            }
            if (!(profileData as ProfileData).age_verified) {
              setCurrentStep("kyc");
            } else {
              router.push("/home");
            }
          } else {
            setCurrentStep("kyc");
          }
        } else {
          setCurrentStep("kyc");
        }
      } else {
        setError("Update failed. Please try again");
      }
    } catch (err) {
      if (ownerRef.current !== submittingOwner) return;
      console.error("[onboarding] handleSubmit error", err);
      setError("Update failed. Please try again");
    } finally {
      if (ownerRef.current === submittingOwner) setIsSaving(false);
    }
  };

  if (isLoading || loadedOwner !== ownerId) {
    return (
      <PageShell user={null} notificationCount={0} maxWidth="3xl">
        <LoadingState type="spinner" text="Loading profile..." />
      </PageShell>
    );
  }

  if (!profile) {
    return (
      <PageShell user={null} notificationCount={0} maxWidth="3xl">
        <div className="card-block p-6 my-6">
          <p role="alert" className="text-error mb-4">
            {error || "Failed to load profile"}
          </p>
          <Button onClick={() => setProfileReadAttempt((attempt) => attempt + 1)}>
            Retry loading profile
          </Button>
        </div>
      </PageShell>
    );
  }

  const currentUser = {
    username: profile?.display_name || "user",
    role: (profile?.role || "fan") as "fan" | "creator",
    avatar: profile?.avatar_url || DEFAULT_AVATAR_CREATOR,
  };

  return (
    <PageShell user={currentUser} notificationCount={0} maxWidth="3xl" hideBottomNav>
      <div className="py-6" data-testid="onboarding-ready">
        <div className="mb-6">
          <h1 className="text-3xl font-bold text-text-primary mb-2">Creator access</h1>
          <p className="text-text-tertiary">
            {profile.role === "creator"
              ? "Manage your profile and check your identity verification status."
              : "New Creator approvals are currently unavailable. Updating your profile or verifying your identity will not grant Creator access."}
          </p>
        </div>

        <div className="card-block p-4 mb-6">
          <div className="flex items-center gap-3">
            {["Profile", "Identity"].map((label, index) => {
              const isActive =
                (currentStep === "profile" && index === 0) || (currentStep === "kyc" && index >= 1);
              return (
                <div key={label} className="flex-1">
                  <div className="text-tiny text-text-tertiary mb-1">{label}</div>
                  <div className="h-1.5 rounded-full bg-surface-raised overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        isActive ? "w-full bg-[var(--wine)]" : "w-0 bg-[var(--wine)]"
                      }`}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {error && (
          <div className="bg-error/10 border border-error/20 rounded-xl p-4 mb-6">
            <p className="text-error font-medium">Error</p>
            <p className="text-small text-text-tertiary mt-1">{error}</p>
          </div>
        )}

        <Card className="card-block p-6">
          {currentStep === "profile" ? (
            <form onSubmit={handleSubmit} className="space-y-6">
              {/* Avatar */}
              <div className="flex flex-col items-center mb-6">
                <Avatar className="w-24 h-24 mb-4">
                  <AvatarImage src={formData.avatar_url || PLACEHOLDER_GENERIC} />
                  <AvatarFallback className="text-2xl">
                    {formData.display_name[0]?.toUpperCase() || "U"}
                  </AvatarFallback>
                </Avatar>
                <Label htmlFor="avatar_url" className="text-small text-text-tertiary">
                  Avatar URL (Optional)
                </Label>
                <Input
                  id="avatar_url"
                  type="url"
                  placeholder="https://example.com/avatar.jpg"
                  value={formData.avatar_url}
                  onChange={(e) => setFormData({ ...formData, avatar_url: e.target.value })}
                  className="mt-2 max-w-md bg-surface-base border-border-base rounded-xl"
                />
              </div>

              {/* Display Name */}
              <div className="space-y-2">
                <Label htmlFor="display_name">
                  Display Name <span className="text-error">*</span>
                </Label>
                <Input
                  id="display_name"
                  type="text"
                  placeholder="Your display name"
                  value={formData.display_name}
                  onChange={(e) => setFormData({ ...formData, display_name: e.target.value })}
                  required
                  disabled={isSaving}
                  className="bg-surface-base border-border-base rounded-xl"
                />
              </div>

              {/* Bio */}
              <div className="space-y-2">
                <Label htmlFor="bio">Bio (Optional)</Label>
                <Textarea
                  id="bio"
                  placeholder="Tell us about yourself..."
                  value={formData.bio}
                  onChange={(e) => setFormData({ ...formData, bio: e.target.value })}
                  rows={4}
                  disabled={isSaving}
                  className="bg-surface-base border-border-base rounded-xl"
                />
              </div>

              {/* Submit Button */}
              <div className="flex gap-4 pt-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => router.push("/home")}
                  disabled={isSaving}
                  className="flex-1 border-border-base bg-surface-base hover:bg-surface-raised rounded-xl active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-[var(--wine)]"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={isSaving}
                  variant="gradient"
                  className="flex-1 rounded-xl :scale-95 focus-visible:ring-2 focus-visible:ring-[var(--wine)] disabled:opacity-50 disabled:shadow-none"
                >
                  {isSaving ? "Saving…" : "Save profile"}
                </Button>
              </div>
            </form>
          ) : (
            <div className="space-y-6">
              <KycStatusCard approvedHref="/creator/studio" />
              <div className="flex gap-4 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setCurrentStep("profile")}
                  className="flex-1 border-border-base bg-surface-base hover:bg-surface-raised rounded-xl active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-[var(--wine)]"
                >
                  Previous
                </Button>
              </div>
            </div>
          )}
        </Card>
      </div>
    </PageShell>
  );
}
