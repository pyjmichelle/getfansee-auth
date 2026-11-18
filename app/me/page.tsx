"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { Camera, LogOut, Loader2, Bookmark } from "@/lib/icons";
import { PageShell } from "@/components/page-shell";
// Card components no longer needed - using Figma div-based layout
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { TabsContent } from "@/components/ui/tabs";
// CenteredContainer no longer needed - using Figma max-w layout
import { signOut } from "@/lib/auth";
import { uploadAvatar } from "@/lib/storage";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { DEFAULT_AVATAR_FAN } from "@/lib/image-fallbacks";
import { ProfileBanner } from "@/components/profile-banner";
import { SettingsTabs } from "@/components/settings-tabs";
import { GlassCard } from "@/components/glass-card";
import { useAuth } from "@/contexts/auth-context";
import { useSkeletonMetric } from "@/hooks/use-skeleton-metric";
import { saveGeneralProfile } from "./profile-save";
import { createProfileWriteGuard, runProfileWrite } from "./profile-write";
import { createProfileReadGuard, fetchEditableProfile } from "./profile-load";

export default function ProfilePage() {
  const router = useRouter();
  // SSR-injected via AuthProvider — synchronously available on first render (P-1).
  const auth = useAuth();
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isCreatingCreator, setIsCreatingCreator] = useState(false);
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [bio, setBio] = useState("");
  const [avatar, setAvatar] = useState("");
  const [currentUser, setCurrentUser] = useState<{
    username: string;
    role: "fan" | "creator";
    avatar?: string;
  } | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [profileReadyUserId, setProfileReadyUserId] = useState<string | null>(null);
  const profileReads = useRef(createProfileReadGuard());
  const profileWrites = useRef(createProfileWriteGuard());
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [activeTab, setActiveTab] = useState("profile");
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [savedCreators, setSavedCreators] = useState<
    | {
        id: string;
        display_name: string | null;
        avatar_url: string | null;
        bio: string | null;
        is_verified?: boolean;
        is_founding_creator?: boolean;
        category?: string | null;
      }[]
    | null
  >(null);
  const [savedError, setSavedError] = useState(false);
  const [savedReloadKey, setSavedReloadKey] = useState(0);
  useSkeletonMetric("me_page", isLoading);

  const authUserId = auth.user?.id;
  const writeOwner = auth.authenticated && authUserId ? authUserId : null;
  // Invalidate during the owner render, before passive effects or an old promise can run.
  profileWrites.current.syncOwner(writeOwner);
  useEffect(() => {
    setIsSaving(false);
    setIsUploadingAvatar(false);
  }, [writeOwner]);
  useEffect(() => {
    const guard = profileWrites.current;
    return () => guard.invalidate();
  }, []);
  const authEmail = auth.user?.email;
  const authDisplayName = auth.profile?.display_name;
  const authAvatar = auth.profile?.avatar_url;
  const authRole = auth.profile?.role;
  const canEditProfile =
    auth.authenticated &&
    !!authUserId &&
    profileReadyUserId === authUserId &&
    !isLoading &&
    !loadError;

  useEffect(() => {
    const guard = profileReads.current;
    const read = guard.beginRead();
    const loadProfile = async () => {
      setProfileReadyUserId(null);
      setIsEditing(false);
      setIsLoading(true);
      setLoadError(null);
      try {
        if (!auth.authenticated || !authUserId) {
          router.push("/auth");
          return;
        }

        setCurrentUserId(authUserId);
        setEmail(authEmail || "");

        // The SSR snapshot omits bio. It can seed display, never editable data.
        if (authRole) {
          setCurrentUser({
            username: authDisplayName || "user",
            role: authRole === "creator" ? "creator" : "fan",
            avatar: authAvatar || undefined,
          });
        }

        const profile = await fetchEditableProfile(authUserId, guard, read);
        if (!profile) return;
        setUsername(profile.display_name || "");
        setBio(profile.bio || "");
        setAvatar(profile.avatar_url || "");
        setCurrentUser({
          username: profile.display_name || "user",
          role: profile.role === "creator" ? "creator" : "fan",
          avatar: profile.avatar_url || undefined,
        });
        setProfileReadyUserId(authUserId);
      } catch (err) {
        if (!guard.isCurrent(read)) return;
        console.error("[me] loadProfile error:", err);
        setLoadError("Couldn't load your full profile. Retry before editing or saving changes.");
      } finally {
        if (guard.isCurrent(read)) setIsLoading(false);
      }
    };

    loadProfile();
    return () => guard.cancelRead(read);
  }, [
    router,
    reloadKey,
    auth.authenticated,
    authUserId,
    authEmail,
    authDisplayName,
    authAvatar,
    authRole,
  ]);

  // Lazy-load saved creators the first time the Saved tab opens. An 8s timeout
  // prevents the loading skeleton from hanging forever if the request never
  // settles (previously it could sit on a permanent grey skeleton).
  useEffect(() => {
    if (activeTab !== "saved" || savedCreators !== null) return;
    let cancelled = false;
    setSavedError(false);
    fetch("/api/save/creator", { signal: AbortSignal.timeout(8000) })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((json) => {
        if (!cancelled) setSavedCreators(json?.creators ?? []);
      })
      .catch(() => {
        if (!cancelled) setSavedError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, savedCreators, savedReloadKey]);

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (
      !file ||
      !currentUserId ||
      !canEditProfile ||
      !profileReads.current.canEdit() ||
      isUploadingAvatar ||
      isSaving
    )
      return;

    profileReads.current.invalidate();
    await runProfileWrite({
      guard: profileWrites.current,
      owner: currentUserId,
      prepare: () => uploadAvatar(file, currentUserId),
      // The server also checks owner against its authenticated cookie identity.
      persist: (avatarUrl, owner) => saveGeneralProfile({ avatar_url: avatarUrl }, owner),
      onStart: () => setIsUploadingAvatar(true),
      onSuccess: (avatarUrl) => {
        setAvatar(avatarUrl);
        setCurrentUser((user) => (user ? { ...user, avatar: avatarUrl } : user));
        toast.success("Avatar updated successfully");
      },
      onError: (err) => {
        console.error("[me] avatar upload error:", err);
        toast.error(err instanceof Error ? err.message : "Failed to upload avatar");
      },
      onFinish: () => {
        setIsUploadingAvatar(false);
        input.value = "";
      },
    });
  };

  const handleSave = async () => {
    if (
      !currentUserId ||
      !canEditProfile ||
      !profileReads.current.canEdit() ||
      isSaving ||
      isUploadingAvatar
    )
      return;

    // 验证昵称唯一性（可选，这里简化处理）
    if (username.trim().length > 0 && username.trim().length < 2) {
      toast.error("Username must be at least 2 characters");
      return;
    }

    profileReads.current.invalidate();
    const updates = {
      display_name: username.trim() || null,
      bio: bio.trim() || null,
      avatar_url: avatar || null,
    };
    await runProfileWrite({
      guard: profileWrites.current,
      owner: currentUserId,
      prepare: async () => updates,
      persist: saveGeneralProfile,
      onStart: () => setIsSaving(true),
      onSuccess: () => {
        setIsEditing(false);
        if (currentUser) {
          setCurrentUser({
            ...currentUser,
            username: username.trim() || "user",
            avatar: avatar || undefined,
          });
        }
        toast.success("Profile updated successfully");
      },
      onError: (err) => {
        console.error("[me] handleSave error:", err);
        toast.error(
          err instanceof Error ? err.message : "Your profile wasn't saved. Please try again."
        );
      },
      onFinish: () => setIsSaving(false),
    });
  };

  const handleCreateCreator = async () => {
    if (!currentUserId || !canEditProfile || !profileReads.current.canEdit() || isCreatingCreator)
      return;

    setIsCreatingCreator(true);
    try {
      // 通过 API 创建 creator
      const createResponse = await fetch("/api/creator/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          display_name: username || email.split("@")[0],
          bio: bio || null,
          avatar_url: avatar || null,
        }),
      });

      if (!createResponse.ok) {
        const errorData = await createResponse.json().catch(() => null);
        if (errorData?.error === "KYC_REQUIRED") {
          toast.info("Identity verification required before becoming a creator");
          router.push("/creator/upgrade/kyc");
          return;
        }
        toast.error("Failed to create creator profile, please try again");
        return;
      }

      if (currentUser) {
        setCurrentUser({ ...currentUser, role: "creator" });
      }
      toast.success("Creator profile created successfully!");
    } catch (err) {
      console.error("[me] handleCreateCreator error:", err);
      toast.error("Failed to create, please try again");
    } finally {
      setIsCreatingCreator(false);
    }
  };

  const handleLogout = async () => {
    setIsLoggingOut(true);
    try {
      // `supabase.auth.signOut()` clears the session cookie directly — no
      // separate endpoint call needed (the old /api/auth/session route this
      // used to hit was removed in the SSR auth rewrite; this fetch was a
      // silent 404 on every logout, P-6).
      await signOut();
      router.push("/auth");
    } catch {
      setIsLoggingOut(false);
      toast.error("Failed to log out. Please try again.");
    }
  };

  if (!isLoading && (loadError || !currentUser)) {
    return (
      <PageShell user={currentUser} notificationCount={0} maxWidth="3xl">
        <div className="py-16 flex flex-col items-center text-center gap-4">
          <p className="text-text-secondary max-w-sm">
            {loadError || "Failed to load your profile. Please try again."}
          </p>
          <Button onClick={() => setReloadKey((k) => k + 1)}>Try again</Button>
        </div>
      </PageShell>
    );
  }

  if (isLoading) {
    return (
      <PageShell user={currentUser} notificationCount={0} maxWidth="3xl">
        <div className="pb-24 space-y-6">
          {/* Hero skeleton */}
          <div className="card-block bg-gradient-subtle p-6 md:p-8 animate-pulse">
            <div className="flex flex-col md:flex-row md:items-center gap-6">
              <div className="flex items-center gap-5">
                <div className="w-24 h-24 rounded-full bg-white/8" />
                <div className="space-y-2">
                  <div className="h-8 w-36 bg-white/8 rounded" />
                  <div className="h-4 w-48 bg-white/8 rounded" />
                  <div className="h-6 w-20 bg-white/8 rounded-full" />
                </div>
              </div>
              <div className="h-10 w-32 bg-white/8 rounded-xl md:ml-auto hidden md:block" />
            </div>
          </div>
          {/* Cards skeleton */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="card-block p-6 md:p-8 h-48 animate-pulse bg-white/5" />
            <div className="card-block p-6 md:p-8 h-48 animate-pulse bg-white/5" />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="card-block p-6 md:p-8 h-40 animate-pulse bg-white/5" />
            <div className="card-block p-6 md:p-8 h-40 animate-pulse bg-white/5" />
          </div>
        </div>
      </PageShell>
    );
  }

  const handlePasswordChange = async () => {
    if (!currentUserId) return;

    if (!oldPassword || !newPassword || !confirmPassword) {
      toast.error("Please fill in all password fields");
      return;
    }

    if (newPassword.length < 8) {
      toast.error("New password must be at least 8 characters");
      return;
    }

    if (newPassword !== confirmPassword) {
      toast.error("New password and confirmation do not match");
      return;
    }

    setIsSaving(true);
    try {
      // 通过 API 更新密码
      const updateResponse = await fetch("/api/profile/password", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          oldPassword,
          newPassword,
        }),
      });

      if (!updateResponse.ok) {
        const errorData = await updateResponse.json();
        toast.error(errorData.error || "Failed to change password, please check your old password");
        return;
      }

      const updateData = await updateResponse.json();
      if (updateData.success) {
        toast.success("Password changed successfully");
        setOldPassword("");
        setNewPassword("");
        setConfirmPassword("");
      } else {
        toast.error("Failed to change password, please check your old password");
      }
    } catch (err) {
      console.error("[me] handlePasswordChange error:", err);
      toast.error("Failed to change password, please try again");
    } finally {
      setIsSaving(false);
    }
  };

  if (!currentUser) return null;

  const settingsTabs = [
    { value: "profile", label: "Profile" },
    { value: "saved", label: "Saved" },
    { value: "account", label: "Account" },
    { value: "security", label: "Security" },
  ];

  return (
    <PageShell user={currentUser} notificationCount={0} maxWidth="5xl">
      <div className="pb-24" data-testid="me-page-ready">
        {/* Profile Banner */}
        <ProfileBanner
          name={username || "Profile"}
          email={email}
          role={currentUser.role}
          avatarUrl={avatar || DEFAULT_AVATAR_FAN}
          action={
            isEditing ? (
              <Button
                onClick={handleSave}
                disabled={!canEditProfile || isSaving || isUploadingAvatar}
              >
                {isSaving ? "Saving..." : "Save Changes"}
              </Button>
            ) : (
              <Button
                variant="outline"
                disabled={!canEditProfile}
                onClick={() => {
                  if (!canEditProfile || !profileReads.current.canEdit()) return;
                  profileReads.current.invalidate();
                  setIsEditing(true);
                }}
              >
                Edit Profile
              </Button>
            )
          }
        />

        {/* PC Two-column | Mobile Single-column */}
        <div className="mt-6 flex flex-col md:flex-row gap-6">
          {/* Left sidebar navigation — desktop only */}
          <aside className="hidden md:flex flex-col gap-1 w-52 shrink-0">
            {settingsTabs.map((tab) => (
              <button
                key={tab.value}
                onClick={() => setActiveTab(tab.value)}
                className={`w-full text-left px-4 py-2.5 rounded-[var(--radius-sm)] border text-small font-medium transition-[background-color,color,border-color] ${
                  activeTab === tab.value
                    ? "bg-[var(--wine)]/15 text-wine-text border-[var(--wine)]/20"
                    : "border-transparent text-text-muted hover:text-white hover:bg-white/6"
                }`}
              >
                {tab.label}
              </button>
            ))}
            {/* Logout shortcut */}
            <div className="mt-4 pt-4 border-t border-white/6">
              <button
                onClick={handleLogout}
                disabled={isLoggingOut}
                className="w-full text-left px-4 py-2.5 rounded-[var(--radius-sm)] text-small font-medium text-[var(--error-text)] hover:bg-[var(--error)]/8 transition-all disabled:opacity-50 flex items-center gap-2"
              >
                {isLoggingOut ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                {isLoggingOut ? "Logging out..." : "Log Out"}
              </button>
            </div>
          </aside>

          {/* Right content area */}
          <div className="flex-1 min-w-0 md:w-0 min-h-[540px]">
            <SettingsTabs value={activeTab} onValueChange={setActiveTab} items={settingsTabs}>
              <TabsContent value="profile" className="mt-4">
                <GlassCard className="p-6">
                  <div className="mb-6 flex items-center gap-5">
                    <div className="relative group">
                      <Avatar className="w-24 h-24">
                        <AvatarImage src={avatar || DEFAULT_AVATAR_FAN} alt="Profile picture" />
                        <AvatarFallback className="text-2xl bg-brand-primary-alpha-10 text-wine-text">
                          {username[0]?.toUpperCase() || email[0]?.toUpperCase() || "U"}
                        </AvatarFallback>
                      </Avatar>
                      {isEditing ? (
                        <label className="absolute inset-0 cursor-pointer rounded-full bg-black/60 opacity-70 hover:opacity-90 transition-opacity flex items-center justify-center">
                          <Camera className="w-6 h-6 text-white" aria-hidden="true" />
                          <input
                            type="file"
                            accept="image/jpeg,image/jpg,image/png,image/webp"
                            onChange={handleAvatarUpload}
                            className="hidden"
                            disabled={!canEditProfile || isUploadingAvatar || isSaving}
                            aria-label="Choose avatar file"
                          />
                        </label>
                      ) : null}
                      {isUploadingAvatar ? (
                        <div className="absolute inset-0 flex items-center justify-center bg-black/50 rounded-full">
                          <Loader2 className="w-6 h-6 text-white animate-spin" aria-hidden="true" />
                        </div>
                      ) : null}
                    </div>
                    <div>
                      <p className="text-small text-text-secondary">
                        Upload a new profile picture (recommended 400x400).
                      </p>
                    </div>
                  </div>

                  <div className="space-y-4">
                    <div>
                      <Label
                        htmlFor="username"
                        className="mb-2 block text-small font-medium text-text-secondary"
                      >
                        Display Name
                      </Label>
                      <Input
                        id="username"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        disabled={!isEditing || !canEditProfile}
                        className="h-10 rounded-xl bg-white/8"
                        placeholder="Enter your display name"
                      />
                    </div>
                    <div>
                      <Label
                        htmlFor="bio"
                        className="mb-2 block text-small font-medium text-text-secondary"
                      >
                        Bio
                      </Label>
                      <Textarea
                        id="bio"
                        value={bio}
                        onChange={(e) => setBio(e.target.value)}
                        disabled={!isEditing || !canEditProfile}
                        placeholder="Tell people a bit about yourself"
                        className="min-h-[96px] rounded-xl bg-white/8"
                        maxLength={200}
                      />
                      <p className="mt-1 text-tiny text-text-tertiary">{bio.length}/200</p>
                    </div>
                  </div>
                </GlassCard>
              </TabsContent>

              <TabsContent value="saved" className="mt-4">
                <GlassCard className="p-6" data-testid="saved-creators-panel">
                  <div className="flex items-center gap-2 mb-4">
                    <Bookmark className="w-4 h-4 text-wine-text" aria-hidden="true" />
                    <h3 className="font-semibold text-text-primary">Saved Creators</h3>
                  </div>
                  {savedError ? (
                    <div className="py-10 text-center">
                      <p className="text-small text-text-tertiary mb-3">
                        Couldn&apos;t load your saved creators.
                      </p>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setSavedCreators(null);
                          setSavedError(false);
                          setSavedReloadKey((k) => k + 1);
                        }}
                      >
                        Try again
                      </Button>
                    </div>
                  ) : savedCreators === null ? (
                    <div className="space-y-3 animate-pulse">
                      {[0, 1, 2].map((i) => (
                        <div key={i} className="h-16 bg-white/5 rounded-xl" />
                      ))}
                    </div>
                  ) : savedCreators.length === 0 ? (
                    <div className="py-10 text-center">
                      <p className="text-small text-text-tertiary mb-3">
                        You haven&apos;t saved any creators yet.
                      </p>
                      <Button variant="outline" size="sm" asChild>
                        <Link href="/creators">Discover creators</Link>
                      </Button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {savedCreators.map((creator) => (
                        <Link
                          key={creator.id}
                          href={`/creator/${creator.id}`}
                          className="flex items-center gap-3 p-3 rounded-xl hover:bg-white/6 transition-colors"
                        >
                          <Avatar className="w-12 h-12 shrink-0">
                            <AvatarImage
                              src={creator.avatar_url || DEFAULT_AVATAR_FAN}
                              alt={creator.display_name || "Creator"}
                            />
                            <AvatarFallback className="bg-brand-primary-alpha-10 text-wine-text">
                              {creator.display_name?.[0]?.toUpperCase() || "C"}
                            </AvatarFallback>
                          </Avatar>
                          <div className="flex-1 min-w-0">
                            <p className="font-semibold text-small text-text-primary truncate">
                              {creator.display_name || "Creator"}
                            </p>
                            {creator.bio && (
                              <p className="text-tiny text-text-tertiary truncate">{creator.bio}</p>
                            )}
                          </div>
                          {creator.category && (
                            <span className="text-tiny px-2 py-0.5 rounded-full bg-white/5 text-text-tertiary shrink-0">
                              {creator.category}
                            </span>
                          )}
                        </Link>
                      ))}
                    </div>
                  )}
                </GlassCard>
              </TabsContent>

              <TabsContent value="account" className="mt-4">
                <GlassCard className="p-6 space-y-5">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-medium text-text-primary">Email Address</p>
                      <p className="text-small text-text-tertiary">{email}</p>
                    </div>
                    <Button variant="outline" size="sm" disabled>
                      Change
                    </Button>
                  </div>
                  <div className="flex items-center justify-between border-t border-border-subtle pt-4">
                    <div>
                      <p className="font-medium text-text-primary">Account Type</p>
                      <p className="text-small text-text-tertiary capitalize">{currentUser.role}</p>
                    </div>
                    {currentUser.role === "fan" ? (
                      <Button
                        onClick={handleCreateCreator}
                        disabled={!canEditProfile || isCreatingCreator}
                        data-testid="become-creator-button"
                        size="sm"
                      >
                        {isCreatingCreator ? "Creating..." : "Become Creator"}
                      </Button>
                    ) : null}
                  </div>
                </GlassCard>
              </TabsContent>

              <TabsContent value="security" className="mt-4">
                <GlassCard className="p-6 space-y-4">
                  <div>
                    <Label
                      htmlFor="oldPassword"
                      className="mb-2 block text-small font-medium text-text-secondary"
                    >
                      Current Password
                    </Label>
                    <Input
                      id="oldPassword"
                      type="password"
                      value={oldPassword}
                      onChange={(e) => setOldPassword(e.target.value)}
                      className="h-10 rounded-xl bg-white/8"
                      placeholder="Enter current password"
                      autoComplete="current-password"
                    />
                  </div>
                  <div>
                    <Label
                      htmlFor="newPassword"
                      className="mb-2 block text-small font-medium text-text-secondary"
                    >
                      New Password
                    </Label>
                    <Input
                      id="newPassword"
                      type="password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="h-10 rounded-xl bg-white/8"
                      placeholder="Enter new password (min 8 characters)"
                      autoComplete="new-password"
                    />
                  </div>
                  <div>
                    <Label
                      htmlFor="confirmPassword"
                      className="mb-2 block text-small font-medium text-text-secondary"
                    >
                      Confirm New Password
                    </Label>
                    <Input
                      id="confirmPassword"
                      type="password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="h-10 rounded-xl bg-white/8"
                      placeholder="Confirm new password"
                      autoComplete="new-password"
                    />
                  </div>
                  <Button
                    onClick={handlePasswordChange}
                    disabled={isSaving || !oldPassword || !newPassword || !confirmPassword}
                    className="w-full"
                  >
                    {isSaving ? "Updating..." : "Update Password"}
                  </Button>
                </GlassCard>
              </TabsContent>
            </SettingsTabs>

            {/* Mobile logout — desktop uses sidebar */}
            <GlassCard className="border-error/30 p-6 mt-4 md:hidden">
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium text-text-primary">Log Out</p>
                  <p className="text-small text-text-tertiary">Sign out of your account</p>
                </div>
                <Button
                  variant="outline"
                  onClick={handleLogout}
                  disabled={isLoggingOut}
                  aria-label="Log out of your account"
                >
                  {isLoggingOut ? (
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />
                  ) : (
                    <LogOut className="w-4 h-4 mr-2" aria-hidden="true" />
                  )}
                  {isLoggingOut ? "Logging out..." : "Log Out"}
                </Button>
              </div>
            </GlassCard>
          </div>
        </div>
      </div>
    </PageShell>
  );
}
