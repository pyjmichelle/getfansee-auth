/**
 * KYC Business Logic Service
 *
 * Server-side only. Orchestrates Didit session lifecycle,
 * state transitions, and database persistence.
 */

import "server-only";

import { createHash } from "node:crypto";

import { getSupabaseAdminClient } from "@/lib/supabase-admin";
import { HttpError } from "@/lib/http-errors";
import { logger } from "@/lib/logger";
import { createDiditSession, type CreateSessionParams } from "./didit-client";
import type { DiditWebhookPayload } from "./didit-mapper";
import {
  KYC_STATUS,
  ACTIVE_SESSION_STATUSES,
  RETRYABLE_STATUSES,
  type KycStatus,
  getKycStatusMeta,
  parseStoredKycStatus,
} from "./kyc-status";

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

/** Versioned, UTF-8 byte-length-prefixed signed core. This identifies a fact,
 * not an individual vendor notification. Unsigned extras never participate. */
export function diditIdentityFactKey(payload: DiditWebhookPayload): string {
  const core = [payload.session_id, payload.status, payload.webhook_type]
    .map((value) => `${Buffer.byteLength(value, "utf8")}:${value}`)
    .join("");
  return createHash("sha256").update(`didit-identity-fact:v1:${core}`).digest("hex");
}

type IdentitySkip =
  | "superseded_session"
  | "unsupported_event"
  | "unknown_status"
  | "invalid_transition";
const IDENTITY_SKIPS: IdentitySkip[] = [
  "superseded_session",
  "unsupported_event",
  "unknown_status",
  "invalid_transition",
];

/** The RPC re-resolves and locks local ownership; no external subject is accepted.
 * Any database error or unrecognized response is retryable failure, never success. */
export async function processWebhookEvent(
  payload: DiditWebhookPayload
): Promise<{ processed: boolean; isDuplicate: boolean; skipped?: IdentitySkip }> {
  const supabase = getSupabaseAdminClient();
  const factKey = diditIdentityFactKey(payload);
  const { data, error } = await supabase.rpc("apply_didit_identity_fact_v1", {
    p_session_id: payload.session_id,
    p_external_status: payload.status,
    p_webhook_type: payload.webhook_type,
  });
  const failure = { processed: false, isDuplicate: false };
  if (error || !data || typeof data !== "object" || Array.isArray(data)) return failure;
  const result = data as Record<string, unknown>;
  if (result.fact_key !== factKey) return failure;
  if (result.outcome === "applied") return { processed: true, isDuplicate: false };
  if (result.outcome === "duplicate") return { processed: true, isDuplicate: true };
  if (result.outcome === "skipped" && IDENTITY_SKIPS.includes(result.reason as IdentitySkip)) {
    return { processed: true, isDuplicate: false, skipped: result.reason as IdentitySkip };
  }
  return failure;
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
