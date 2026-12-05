/**
 * KYC Business Logic Service
 *
 * Server-side only. Orchestrates Didit session lifecycle,
 * state transitions, and database persistence.
 */

import "server-only";

import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { HttpError } from "@/lib/http-errors";
import { logger } from "@/lib/logger";
import { createDiditSession, type CreateSessionParams } from "./didit-client";
import { mapDiditStatus, shouldTransition, type DiditWebhookPayload } from "./didit-mapper";
import {
  KYC_STATUS,
  ACTIVE_SESSION_STATUSES,
  RETRYABLE_STATUSES,
  type KycStatus,
  getKycStatusMeta,
  parseStoredKycStatus,
} from "./kyc-status";
import { transitionToKycVerified } from "@/lib/ambassador/bind";
import { isAlphaPhase } from "@/lib/constants/alpha";

// ─── Types ───────────────────────────────────────────────

export interface KycStatusResponse {
  status: KycStatus;
  displayStatus: string;
  message: string;
  canRetry: boolean;
  canContinue: boolean;
  canStart: boolean;
  sessionId: string | null;
  verificationUrl: string | null;
  decidedAt: string | null;
}

export interface CreateSessionResult {
  sessionId: string;
  verificationUrl: string;
  sessionToken: string;
  isExisting: boolean;
}

// ─── Read Operations ─────────────────────────────────────

/**
 * Get the current KYC status for a user, ready for API/UI consumption.
 */
export async function getKycStatus(userId: string): Promise<KycStatusResponse> {
  const supabase = getSupabaseAdminClient();

  const { data: verification, error: verificationError } = await supabase
    .from("creator_verifications")
    .select("status, kyc_session_id, kyc_verification_url, kyc_decided_at")
    .eq("user_id", userId)
    .maybeSingle();

  if (verificationError) throw new Error("Failed to read KYC verification");
  const status = verification ? parseStoredKycStatus(verification.status) : KYC_STATUS.NOT_STARTED;
  const meta = getKycStatusMeta(status);

  // If session is active, fetch the latest session URL
  let verificationUrl = meta.canContinue ? (verification?.kyc_verification_url ?? null) : null;
  if (
    ACTIVE_SESSION_STATUSES.includes(status) &&
    verification?.kyc_session_id &&
    !verificationUrl
  ) {
    const { data: session, error: sessionError } = await supabase
      .from("kyc_sessions")
      .select("verification_url")
      .eq("external_session_id", verification.kyc_session_id)
      .eq("user_id", userId)
      .single();
    if (sessionError || !session?.verification_url) throw new Error("Failed to read KYC session");
    verificationUrl = session.verification_url;
  }

  return {
    status,
    displayStatus: meta.label,
    message: meta.description,
    canRetry: meta.canRetry,
    canContinue: meta.canContinue,
    canStart: meta.canStartVerification,
    sessionId: verification?.kyc_session_id ?? null,
    verificationUrl,
    decidedAt: verification?.kyc_decided_at ?? null,
  };
}

// ─── Session Creation ────────────────────────────────────

/**
 * Create or resume a Didit verification session for a user.
 *
 * - If an active session exists, returns it instead of creating a new one.
 * - If the user's status doesn't allow a new session, throws.
 */
export async function createOrResumeSession(
  userId: string,
  callbackUrl: string,
  userEmail?: string
): Promise<CreateSessionResult> {
  const supabase = getSupabaseAdminClient();

  // 1. Check current verification record
  const { data: verification, error: verificationError } = await supabase
    .from("creator_verifications")
    .select("status, kyc_session_id")
    .eq("user_id", userId)
    .maybeSingle();

  if (verificationError) throw new Error("Failed to read KYC verification");
  const currentStatus = verification
    ? parseStoredKycStatus(verification.status)
    : KYC_STATUS.NOT_STARTED;

  // 2. If there's an active session, return it
  if (ACTIVE_SESSION_STATUSES.includes(currentStatus) && verification?.kyc_session_id) {
    const { data: existingSession, error: existingSessionError } = await supabase
      .from("kyc_sessions")
      .select("external_session_id, verification_url, session_token")
      .eq("external_session_id", verification.kyc_session_id)
      .eq("user_id", userId)
      .single();

    if (existingSessionError) throw new Error("Failed to read existing KYC session");
    if (existingSession?.verification_url) {
      return {
        sessionId: existingSession.external_session_id,
        verificationUrl: existingSession.verification_url,
        sessionToken: existingSession.session_token ?? "",
        isExisting: true,
      };
    }
  }

  // 3. Check if user is allowed to create a new session
  if (currentStatus !== KYC_STATUS.NOT_STARTED && !RETRYABLE_STATUSES.includes(currentStatus)) {
    if (currentStatus === KYC_STATUS.APPROVED) {
      throw new HttpError(409, "KYC_ALREADY_APPROVED", "Identity verification is already approved");
    }
    if (currentStatus === KYC_STATUS.SUBMITTED) {
      throw new HttpError(409, "KYC_UNDER_REVIEW", "Identity verification is under review");
    }
    throw new HttpError(
      409,
      "KYC_SESSION_UNAVAILABLE",
      "Cannot start a new verification session in the current state"
    );
  }

  // 4. Call Didit API to create session
  const params: CreateSessionParams = {
    vendorData: userId,
    callbackUrl,
    metadata: { source: "getfansee-creator-kyc" },
  };
  if (userEmail) {
    params.contactDetails = { email: userEmail };
  }

  const diditResponse = await createDiditSession(params);

  // 5. Record session in kyc_sessions
  const { error: sessionError } = await supabase.from("kyc_sessions").insert({
    user_id: userId,
    external_session_id: diditResponse.session_id,
    workflow_id: diditResponse.workflow_id,
    verification_url: diditResponse.verification_url,
    session_token: diditResponse.session_token,
    status: KYC_STATUS.INITIATED,
    vendor_data: userId,
  });

  if (sessionError) {
    logger.error("[kyc-service] Failed to record kyc_session", sessionError, { userId });
    throw new Error("Failed to record KYC session");
  }

  // 6. Upsert creator_verifications record
  // real_name / birth_date / country are nullable after migration 041;
  // Didit will provide identity data via webhook — no placeholders needed.
  const verificationData = {
    user_id: userId,
    status: KYC_STATUS.INITIATED,
    kyc_provider: "didit",
    kyc_session_id: diditResponse.session_id,
    kyc_verification_url: diditResponse.verification_url,
    kyc_external_status: diditResponse.status,
    kyc_started_at: new Date().toISOString(),
    kyc_last_error: null,
  };

  const { error: upsertError } = await supabase
    .from("creator_verifications")
    .upsert(verificationData, { onConflict: "user_id" });

  if (upsertError) {
    logger.error("[kyc-service] Failed to upsert creator_verifications", upsertError, { userId });
    throw new Error("Failed to initialize verification record");
  }

  // These writes are not atomic: a failed audit leaves a persisted session that can
  // be resumed. Do not claim this creation succeeded when its audit failed.
  const eventRecorded = await recordKycEvent(userId, "session.created", diditResponse.session_id, {
    statusBefore: currentStatus,
    statusAfter: KYC_STATUS.INITIATED,
  });
  if (!eventRecorded) throw new Error("Failed to audit KYC session creation");

  return {
    sessionId: diditResponse.session_id,
    verificationUrl: diditResponse.verification_url,
    sessionToken: diditResponse.session_token,
    isExisting: false,
  };
}

// ─── Webhook Processing ──────────────────────────────────

/**
 * Process a Didit webhook event. Handles idempotency, status mapping,
 * event recording, and database updates.
 *
 * Returns true if the event was processed (or already processed).
 */
export async function processWebhookEvent(
  payload: DiditWebhookPayload
): Promise<{ processed: boolean; isDuplicate: boolean; skipped?: "superseded_session" }> {
  const supabase = getSupabaseAdminClient();
  const externalSessionId = payload.session_id;
  const eventId =
    payload.event_id ?? `${externalSessionId}-${payload.status}-${payload.timestamp ?? Date.now()}`;

  // Resolve and validate ownership before recording deduplication. Unknown or
  // stale sessions must never consume an event intended for a current session.
  const binding = await resolveDiditWebhookBinding(externalSessionId);
  if (binding.kind !== "kyc") return { processed: false, isDuplicate: false };
  const userId = binding.userId;
  const { data: verification, error: verificationError } = await supabase
    .from("creator_verifications")
    .select("user_id, status, kyc_session_id")
    .eq("user_id", userId)
    .single();
  if (verificationError || !verification || verification.user_id !== userId) {
    return { processed: false, isDuplicate: false };
  }
  if (verification.kyc_session_id !== externalSessionId) {
    return { processed: true, isDuplicate: false, skipped: "superseded_session" };
  }
  const currentStatus = parseStoredKycStatus(verification.status);
  const newInternalStatus = mapDiditStatus(payload.status);

  // This remains a non-transactional dedupe marker; binding checks above do not
  // solve the separate multi-table atomicity/retry problem.
  const { error: dedupeError } = await supabase.from("webhook_events").insert({
    provider: "didit",
    event_id: eventId,
    payload_hash: simpleHash(JSON.stringify(payload)),
    status: "processed",
  });
  if (dedupeError?.code === "23505") return { processed: true, isDuplicate: true };
  if (dedupeError) return { processed: false, isDuplicate: false };

  // 5. Check if transition is valid
  if (!shouldTransition(currentStatus, newInternalStatus)) {
    logger.info("[kyc-service] Skipping invalid status transition", {
      userId,
      currentStatus,
      newInternalStatus,
      externalStatus: payload.status,
    });
    await recordKycEvent(userId, payload.webhook_type, externalSessionId, {
      statusBefore: currentStatus,
      statusAfter: currentStatus,
      skipped: true,
      payload: payload,
    });
    return { processed: true, isDuplicate: false };
  }

  // 6. Build update payload
  const now = new Date().toISOString();
  const updateData: Record<string, unknown> = {
    status: newInternalStatus,
    kyc_external_status: payload.status,
    kyc_raw_payload: payload,
  };

  if (newInternalStatus === KYC_STATUS.APPROVED || newInternalStatus === KYC_STATUS.DECLINED) {
    updateData.kyc_decided_at = now;
  }
  if (newInternalStatus === KYC_STATUS.SUBMITTED) {
    updateData.kyc_submitted_at = now;
  }
  if (newInternalStatus === KYC_STATUS.APPROVED) {
    updateData.kyc_age_verified = true;
  }

  // 7. Update creator_verifications
  const { data: updatedVerification, error: updateError } = await supabase
    .from("creator_verifications")
    .update(updateData)
    .eq("user_id", userId)
    .eq("kyc_session_id", externalSessionId)
    .select("user_id");

  if (updateError || updatedVerification?.length !== 1) {
    return { processed: false, isDuplicate: false };
  }

  // 8. Update kyc_sessions
  const { data: updatedSession, error: sessionUpdateError } = await supabase
    .from("kyc_sessions")
    .update({ status: newInternalStatus })
    .eq("external_session_id", externalSessionId)
    .eq("user_id", userId)
    .select("user_id");
  if (sessionUpdateError || updatedSession?.length !== 1) {
    return { processed: false, isDuplicate: false };
  }

  // 9. If approved: activate creator role + age_verified + is_verified badge
  if (newInternalStatus === KYC_STATUS.APPROVED) {
    const { error: profileError } = await supabase
      .from("profiles")
      .update({ age_verified: true, role: "creator", is_verified: true })
      .eq("id", userId);

    if (profileError) {
      logger.error("[kyc-service] Failed to activate creator profile", profileError, { userId });
    }

    // Pre-Payment Alpha: creators who complete KYC during Alpha become
    // Founding Creators (permanent badge + Beta 0% commission window).
    // Separate best-effort update so environments without migration 046
    // don't break creator activation.
    if (isAlphaPhase()) {
      const { error: foundingError } = await supabase
        .from("profiles")
        .update({ is_founding_creator: true })
        .eq("id", userId);
      if (foundingError) {
        logger.warn("[kyc-service] Failed to grant Founding Creator badge (migration 046?)", {
          userId,
          error: foundingError.message,
        });
      } else {
        logger.info("[kyc-service] Founding Creator badge granted", { userId });
      }
    }

    // Ensure creators record exists so the user appears in creator listings
    const { data: existingProfile } = await supabase
      .from("profiles")
      .select("display_name, email")
      .eq("id", userId)
      .single();

    const fallbackName =
      existingProfile?.display_name ?? existingProfile?.email?.split("@")[0] ?? "creator";
    const { error: creatorsError } = await supabase
      .from("creators")
      .upsert({ id: userId, display_name: fallbackName }, { onConflict: "id" });

    if (creatorsError) {
      logger.error("[kyc-service] Failed to upsert creators record", creatorsError, { userId });
    }

    logger.info("[kyc-service] Creator activated via KYC approval", { userId });

    // Ambassador: transition attribution to kyc_verified + evaluate qualification.
    // Best-effort — never throws; KYC flow must not be blocked.
    transitionToKycVerified(userId).catch((err) => {
      logger.warn("[kyc-service] ambassador transitionToKycVerified failed (non-fatal)", {
        userId,
        err,
      });
    });
  }

  // 10. Record audit event
  await recordKycEvent(userId, payload.webhook_type, externalSessionId, {
    statusBefore: currentStatus,
    statusAfter: newInternalStatus,
    payload,
  });

  logger.info("[kyc-service] Webhook processed", {
    userId,
    sessionId: externalSessionId,
    transition: `${currentStatus} -> ${newInternalStatus}`,
  });

  return { processed: true, isDuplicate: false };
}

// ─── Admin Operations ────────────────────────────────────

/**
 * Get KYC verifications for admin review, including Didit metadata.
 */
export async function getKycVerificationsForAdmin() {
  const supabase = getSupabaseAdminClient();
  // creator_verifications.user_id references auth.users, not public.profiles.
  const { data, error } = await supabase
    .from("creator_verifications")
    .select(
      "id, user_id, status, created_at, kyc_provider, kyc_started_at, kyc_submitted_at, kyc_decided_at"
    )
    .in("status", ["pending", "initiated", "in_progress", "submitted"])
    .order("created_at", { ascending: false });
  if (error || !Array.isArray(data)) throw new Error("Failed to read KYC verifications");
  const rows = data;
  if (!rows.length) return [];
  const { data: profiles, error: profileError } = await supabase
    .from("profiles")
    .select("id, display_name")
    .in("id", [...new Set(rows.map((row) => row.user_id))]);
  if (profileError || !Array.isArray(profiles))
    throw new Error("Failed to read verification profiles");
  const names = new Map(profiles.map((profile) => [profile.id, profile.display_name]));
  return rows.map((row) => ({
    id: row.id,
    user_id: row.user_id,
    status: parseStoredKycStatus(row.status),
    created_at: row.created_at,
    kyc_provider: row.kyc_provider,
    kyc_started_at: row.kyc_started_at,
    kyc_submitted_at: row.kyc_submitted_at,
    kyc_decided_at: row.kyc_decided_at,
    user: { display_name: names.get(row.user_id) ?? null },
  }));
}

/** Legacy verification endpoint, with the same stored-status and failure contract. */
export async function getKycVerification(userId: string) {
  const supabase = getSupabaseAdminClient();
  const { data, error } = await supabase
    .from("creator_verifications")
    .select("id, status, reviewed_at, rejection_reason")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error("Failed to read KYC verification");
  return data
    ? {
        id: data.id,
        status: parseStoredKycStatus(data.status),
        reviewed_at: data.reviewed_at,
        rejection_reason: data.rejection_reason,
      }
    : null;
}

// ─── Helpers ─────────────────────────────────────────────

export type DiditWebhookBinding =
  | { kind: "kyc"; userId: string; sessionId: string }
  | { kind: "age"; checkId: string; sessionId: string; provider: "didit" };

/** No vendor metadata participates in routing or ownership. */
export async function resolveDiditWebhookBinding(sessionId: string): Promise<DiditWebhookBinding> {
  const supabase = getSupabaseAdminClient();
  const { data: session, error: sessionError } = await supabase
    .from("kyc_sessions")
    .select("user_id, external_session_id")
    .eq("external_session_id", sessionId)
    .maybeSingle();
  const { data: check, error: checkError } = await supabase
    .from("age_assurance_checks")
    .select("id, provider_session_id, provider")
    .eq("provider_session_id", sessionId)
    .eq("provider", "didit")
    .maybeSingle();
  if (sessionError || checkError || Boolean(session) === Boolean(check)) {
    throw new Error("Didit session binding unavailable");
  }
  if (session) {
    if (!session.user_id || session.external_session_id !== sessionId)
      throw new Error("Invalid KYC session binding");
    return { kind: "kyc", userId: session.user_id, sessionId };
  }
  if (!check?.id || check.provider_session_id !== sessionId || check.provider !== "didit")
    throw new Error("Invalid age session binding");
  return { kind: "age", checkId: check.id, sessionId, provider: "didit" };
}

async function recordKycEvent(
  userId: string,
  eventType: string,
  externalSessionId: string | null,
  details: Record<string, unknown>
) {
  const supabase = getSupabaseAdminClient();
  const { error } = await supabase.from("kyc_events").insert({
    user_id: userId,
    event_type: eventType,
    external_session_id: externalSessionId,
    internal_status_before: details.statusBefore as string | null,
    internal_status_after: details.statusAfter as string | null,
    payload_json: details.payload ?? null,
    error_message: details.error as string | null,
  });

  if (error) {
    logger.warn("[kyc-service] Failed to record kyc_event", { userId, error: error.message });
  }
  return !error;
}

function simpleHash(input: string): string {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    const char = input.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash |= 0;
  }
  return hash.toString(16);
}
