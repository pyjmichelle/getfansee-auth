"use client";

import "./tips.css";
import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowLeft, AlertTriangle } from "@/lib/icons";
import { PageShell } from "@/components/page-shell";
import { StudioShell } from "@/components/shells/studio-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/contexts/auth-context";
import {
  DEFAULT_TIP_SETTINGS,
  looksLikeQuidProQuo,
  THANK_YOU_MAX,
  UNIT_LABEL_MAX,
  GOAL_TITLE_MAX,
  validateTipSettingsInput,
  type CreatorTipSettings,
} from "@/lib/tips";
import { PLATFORM_TIP_FEE_BPS } from "@/lib/constants/fees";

const FEE_PERCENT = (PLATFORM_TIP_FEE_BPS / 100).toString();

function centsToDollarStr(cents: number): string {
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
}

export default function CreatorTipSettingsPage() {
  const auth = useAuth();
  return <TipSettingsForm key={auth.user?.id} />;
}

function TipSettingsForm() {
  const router = useRouter();
  const auth = useAuth();
  const owner = auth.authenticated ? auth.user?.id : undefined;
  const creator = auth.profile?.role === "creator";
  const currentUser = creator
    ? {
        username: auth.profile?.display_name || "creator",
        role: "creator" as const,
        avatar: auth.profile?.avatar_url || undefined,
      }
    : null;
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [version, setVersion] = useState("");
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);

  // Form state
  const [enabled, setEnabled] = useState(DEFAULT_TIP_SETTINGS.enabled);
  const [unitLabel, setUnitLabel] = useState(DEFAULT_TIP_SETTINGS.unit_label);
  const [unitEmoji, setUnitEmoji] = useState(DEFAULT_TIP_SETTINGS.unit_emoji);
  const [presetStrs, setPresetStrs] = useState<string[]>(
    DEFAULT_TIP_SETTINGS.preset_amounts_cents.map(centsToDollarStr)
  );
  const [thankYou, setThankYou] = useState("");
  const [goalEnabled, setGoalEnabled] = useState(false);
  const [goalTitle, setGoalTitle] = useState("");
  const [goalTargetStr, setGoalTargetStr] = useState("");
  const [showSupporters, setShowSupporters] = useState(true);
  const [agreed, setAgreed] = useState(false);

  useEffect(() => {
    if (!owner || !creator) {
      router.replace(owner ? "/home" : "/auth");
      return;
    }
    const controller = new AbortController();
    (async () => {
      try {
        setIsLoading(true);
        setLoadFailed(false);
        const res = await fetch("/api/creator/tip-settings", {
          signal: controller.signal,
          cache: "no-store",
          headers: { "X-Expected-User-Id": owner },
        });
        if (!res.ok) throw Error();
        const data = await res.json();
        if (controller.signal.aborted) return;
        const s: CreatorTipSettings = data.settings;
        if (
          data.success !== true ||
          typeof data.version !== "string" ||
          !data.version ||
          !s ||
          !Object.keys(DEFAULT_TIP_SETTINGS).every((k) => Object.hasOwn(s, k)) ||
          !validateTipSettingsInput(s).ok ||
          (s.goal_target_cents != null && !Number.isSafeInteger(s.goal_target_cents))
        )
          throw Error();
        setVersion(data.version);
        setAgreed(false);
        setConflict(false);
        setEnabled(s.enabled);
        setUnitLabel(s.unit_label);
        setUnitEmoji(s.unit_emoji);
        setPresetStrs(
          (s.preset_amounts_cents?.length
            ? s.preset_amounts_cents
            : DEFAULT_TIP_SETTINGS.preset_amounts_cents
          ).map(centsToDollarStr)
        );
        setThankYou(s.thank_you_message ?? "");
        setGoalEnabled(s.goal_enabled);
        setGoalTitle(s.goal_title ?? "");
        setGoalTargetStr(s.goal_target_cents ? centsToDollarStr(s.goal_target_cents) : "");
        setShowSupporters(s.show_supporters);
      } catch {
        if (!controller.signal.aborted) setLoadFailed(true);
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    })();
    return () => controller.abort();
  }, [router, owner, creator, retry]);

  const thankYouWarning = looksLikeQuidProQuo(thankYou);

  const handlePresetChange = (idx: number, val: string) => {
    setPresetStrs((prev) => prev.map((p, i) => (i === idx ? val : p)));
  };

  const handleSave = async () => {
    if (!version || conflict || saving || loadFailed || !owner || !creator) return;
    if (!agreed) {
      toast.error("Please confirm the tipping rules before saving.");
      return;
    }

    // Parse presets → cents
    const presetCents: number[] = [];
    for (const s of presetStrs) {
      const n = parseFloat(s);
      if (!/^\d+(?:\.\d{1,2})?$/.test(s) || n <= 0) {
        toast.error("Use positive USD amounts with up to two decimal places.");
        return;
      }
      const cents = Math.round(n * 100);
      if (cents < 100 || cents > 50_000) {
        toast.error("Preset amounts must be between $1 and $500.");
        return;
      }
      presetCents.push(cents);
    }
    if (presetCents.length === 0) {
      toast.error("Add at least one preset amount.");
      return;
    }

    let goalTargetCents: number | null = null;
    if (goalEnabled) {
      const g = parseFloat(goalTargetStr);
      if (
        !/^\d+(?:\.\d{1,2})?$/.test(goalTargetStr) ||
        g <= 0 ||
        !Number.isSafeInteger(Math.round(g * 100))
      ) {
        toast.error("Use a positive USD target with up to two decimal places.");
        return;
      }
      goalTargetCents = Math.round(g * 100);
    }

    setSaving(true);
    try {
      const res = await fetch("/api/creator/tip-settings", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-Expected-User-Id": owner,
          "X-Settings-Version": version,
        },
        body: JSON.stringify({
          enabled,
          unit_label: unitLabel,
          unit_emoji: unitEmoji,
          preset_amounts_cents: presetCents,
          thank_you_message: thankYou.trim() || null,
          goal_enabled: goalEnabled,
          goal_title: goalEnabled ? goalTitle.trim() || null : null,
          goal_target_cents: goalTargetCents,
          show_supporters: showSupporters,
        }),
      });
      const data = await res.json();
      if (res.status === 409 || res.status === 428) {
        setConflict(true);
        return;
      }
      if (res.ok && data.success === true && data.settings && typeof data.version === "string") {
        setVersion(data.version);
        if (data.warning) {
          toast.warning(data.warning);
        } else {
          toast.success("Tip settings saved.");
        }
      } else {
        toast.error(data.error ?? "Failed to save settings.");
      }
    } catch {
      toast.error("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  if (!owner || !currentUser) return null;
  if (loadFailed)
    return (
      <PageShell theme="neutral" user={currentUser} notificationCount={0}>
        <div className="py-10 space-y-4">
          <p role="alert">Unable to load tip settings. Your settings have not changed.</p>
          <Button onClick={() => setRetry((n) => n + 1)}>Try again</Button>
        </div>
      </PageShell>
    );
  if (isLoading) {
    return (
      <PageShell
        theme="neutral"
        mainClassName="w-full min-w-0"
        className="creator-tips"
        user={currentUser}
        notificationCount={0}
        maxWidth="6xl"
      >
        <div className="pb-24 animate-pulse space-y-6">
          <div className="h-10 w-48 bg-surface-raised rounded" />
          <div className="h-64 bg-surface-raised rounded-2xl" />
          <div className="h-48 bg-surface-raised rounded-2xl" />
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell
      theme="neutral"
      mainClassName="w-full min-w-0"
      className="creator-tips"
      user={currentUser}
      notificationCount={0}
      maxWidth="6xl"
    >
      <div className="pb-6">
        <StudioShell>
          <fieldset disabled={saving} aria-busy={saving} className="tips-form min-w-0 space-y-4">
            {/* Header */}
            <div className="flex items-center gap-4">
              <Link href="/creator/studio" className="tips-back" aria-label="Back to studio">
                <ArrowLeft size={22} />
              </Link>
              <div>
                <h1>Tip settings</h1>
                <p className="text-text-tertiary text-small mt-1">
                  Choose how fans can support your work.
                </p>
              </div>
            </div>

            {/* Compliance notice */}
            <div className="card-block p-4 bg-[var(--premium)]/5 border border-[var(--premium)]/20 flex gap-3">
              <AlertTriangle size={18} className="text-[var(--premium)] shrink-0 mt-0.5" />
              <div className="text-small text-text-secondary space-y-1">
                <p className="font-medium text-text-primary">Tips are voluntary gratuities</p>
                <p>
                  Never promise content, services, messages or rewards in exchange for tips. The
                  standard service fee is {FEE_PERCENT}%. Your rate may vary.
                </p>
              </div>
            </div>

            {/* Enable toggle */}
            <div className="card-block p-5 flex items-center justify-between">
              <div>
                <Label htmlFor="tips-accept" className="text-text-primary font-semibold">
                  Accept tips
                </Label>
                <p className="text-small text-text-tertiary mt-0.5">
                  Show the tip / support panel on your profile and posts.
                </p>
              </div>
              <Switch
                id="tips-accept"
                checked={enabled}
                onCheckedChange={setEnabled}
                aria-label="Accept tips"
              />
            </div>

            {/* Appearance */}
            <div className="card-block p-5 space-y-4">
              <h2 className="font-semibold text-text-primary">Panel appearance</h2>
              <div className="grid sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <Label htmlFor="unit-label" className="text-small text-text-secondary">
                    Unit label
                  </Label>
                  <Input
                    id="unit-label"
                    value={unitLabel}
                    maxLength={UNIT_LABEL_MAX}
                    onChange={(e) => setUnitLabel(e.target.value)}
                    placeholder="coffee"
                    className="mt-1"
                  />
                </div>
                <div>
                  <Label htmlFor="unit-emoji" className="text-small text-text-secondary">
                    Emoji
                  </Label>
                  <Input
                    id="unit-emoji"
                    value={unitEmoji}
                    maxLength={8}
                    onChange={(e) => setUnitEmoji(e.target.value)}
                    placeholder="☕"
                    className="mt-1 text-center"
                  />
                </div>
              </div>
              <p className="text-tiny text-text-tertiary">
                Preview: Buy {currentUser?.username || "you"} a {unitLabel || "coffee"} {unitEmoji}
              </p>
            </div>

            {/* Preset amounts */}
            <div className="card-block p-5 space-y-4">
              <h2 className="font-semibold text-text-primary">Preset amounts (USD)</h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {presetStrs.map((val, idx) => (
                  <div key={idx} className="relative">
                    <span
                      aria-hidden="true"
                      className="tips-dollar absolute left-3 top-1/2 -translate-y-1/2 text-text-muted text-small pointer-events-none z-10"
                    >
                      $
                    </span>
                    <Input
                      type="number"
                      step="0.01"
                      inputMode="decimal"
                      min="1"
                      max="500"
                      value={val}
                      onChange={(e) => handlePresetChange(idx, e.target.value)}
                      className="pl-7"
                      aria-label={`Preset amount ${idx + 1}`}
                    />
                  </div>
                ))}
              </div>
              <p className="text-tiny text-text-tertiary">
                Fans can also enter a custom amount ($1–$500).
              </p>
            </div>

            {/* Thank-you message */}
            <div className="card-block p-5 space-y-3">
              <h2 className="font-semibold text-text-primary">Thank-you message</h2>
              <Textarea
                aria-label="Thank-you message"
                value={thankYou}
                maxLength={THANK_YOU_MAX}
                onChange={(e) => setThankYou(e.target.value)}
                rows={3}
                placeholder="Thanks so much for the support — it means the world!"
                className="resize-none"
              />
              <div className="flex items-center justify-between">
                <p className="text-tiny text-text-tertiary">
                  Shown to fans after they tip. Keep it a genuine thank-you.
                </p>
                <span className="tips-count text-tiny text-text-muted whitespace-nowrap shrink-0">
                  {`${thankYou.length}/${THANK_YOU_MAX}`}
                </span>
              </div>
              {thankYouWarning && (
                <div className="flex gap-2 text-tiny text-[var(--premium)] bg-[var(--premium)]/10 rounded-lg p-2.5">
                  <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                  <span>
                    This message looks like it promises something in exchange for a tip. Tips must
                    stay voluntary — remove any quid-pro-quo wording or it may be removed.
                  </span>
                </div>
              )}
            </div>

            {/* Goal */}
            <div className="card-block p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <Label htmlFor="tips-goal" className="text-text-primary font-semibold">
                    Support goal
                  </Label>
                  <p className="text-small text-text-tertiary mt-0.5">
                    Show a progress bar toward a funding goal.
                  </p>
                </div>
                <Switch
                  id="tips-goal"
                  checked={goalEnabled}
                  onCheckedChange={setGoalEnabled}
                  aria-label="Enable support goal"
                />
              </div>
              {goalEnabled && (
                <div className="grid sm:grid-cols-3 gap-4">
                  <div className="sm:col-span-2">
                    <Label htmlFor="goal-title" className="text-small text-text-secondary">
                      Goal title
                    </Label>
                    <Input
                      id="goal-title"
                      value={goalTitle}
                      maxLength={GOAL_TITLE_MAX}
                      onChange={(e) => setGoalTitle(e.target.value)}
                      placeholder="New camera fund"
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <Label htmlFor="goal-target" className="text-small text-text-secondary">
                      Target ($)
                    </Label>
                    <Input
                      id="goal-target"
                      type="number"
                      step="0.01"
                      inputMode="decimal"
                      min="1"
                      value={goalTargetStr}
                      onChange={(e) => setGoalTargetStr(e.target.value)}
                      placeholder="500"
                      className="mt-1"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Supporters visibility */}
            <div className="card-block p-5 flex items-center justify-between">
              <div>
                <Label htmlFor="tips-recent" className="text-text-primary font-semibold">
                  Show recent supporters
                </Label>
                <p className="text-small text-text-tertiary mt-0.5">
                  Show recent supporters’ names, photos and relative tip times publicly. Messages
                  stay private.
                </p>
              </div>
              <Switch
                id="tips-recent"
                checked={showSupporters}
                onCheckedChange={setShowSupporters}
                aria-label="Show recent supporters"
              />
            </div>

            {/* Confirmation + save */}
            <div className="card-block p-5 space-y-4">
              <label className="gfs-check-row cursor-pointer">
                <Checkbox checked={agreed} onCheckedChange={(v) => setAgreed(v === true)} />
                <span className="gfs-check-label text-text-secondary">
                  I understand tips are voluntary gratuities. I will not promise any content,
                  service, message, or reward in exchange for a tip, and I agree to the{" "}
                  <Link href="/acceptable-use" className="text-wine-text underline" target="_blank">
                    Acceptable Use Policy
                  </Link>{" "}
                  and{" "}
                  <Link href="/terms" className="text-wine-text underline" target="_blank">
                    Terms of Service
                  </Link>
                  .
                </span>
              </label>
              {conflict && (
                <div className="space-y-2">
                  <p role="alert">Settings changed elsewhere. Your edits were not saved.</p>
                  <Button variant="outline" onClick={() => setRetry((n) => n + 1)}>
                    Reload saved settings
                  </Button>
                </div>
              )}
              <Button
                variant="default"
                size="lg"
                className="tips-save w-full md:w-auto px-8"
                disabled={!agreed || saving || conflict}
                onClick={handleSave}
                loading={saving}
              >
                Save settings
              </Button>
            </div>
          </fieldset>
        </StudioShell>
      </div>
    </PageShell>
  );
}
