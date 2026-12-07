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
  const { data, error } = await supabase.rpc("reserve_kyc_session_v1", { p_user_id: userId });
  if (error || !data || typeof data !== "object" || Array.isArray(data))
    throw new Error("Failed to reserve KYC session");
  const reservation = data as Record<string, unknown>;
  if (reservation.outcome === "existing") return sessionResult(reservation, true);
  if (reservation.outcome === "unavailable") {
    const status = reservation.status;
    throw new HttpError(
      409,
      status === "approved"
        ? "KYC_ALREADY_APPROVED"
        : status === "submitted"
          ? "KYC_UNDER_REVIEW"
          : "KYC_SESSION_UNAVAILABLE",
      status === "approved"
        ? "Identity verification is already approved"
        : status === "submitted"
          ? "Identity verification is under review"
          : "Cannot start a new verification session in the current state"
    );
  }
  if (reservation.outcome === "uncertain" || reservation.outcome === "legacy_orphan") {
    // No timeout takeover: a lost response does not prove the provider did nothing.
    logger.warn("[kyc-service] Session creation requires reconciliation", {
      userId,
      attemptId: reservation.attempt_id,
      reason: reservation.outcome,
    });
    throw new Error("KYC session creation requires reconciliation");
  }
  if (
    !["reserved", "recover"].includes(String(reservation.outcome)) ||
    typeof reservation.attempt_id !== "string" ||
    !reservation.attempt_id
  )
    throw new Error("Invalid KYC session reservation");

  if (reservation.outcome === "reserved") {
    const params: CreateSessionParams = {
      vendorData: userId,
      callbackUrl,
      metadata: { source: "getfansee-creator-kyc" },
    };
    if (userEmail) params.contactDetails = { email: userEmail };
    // Any provider/parse/persistence failure leaves the durable reservation closed
    // to another POST. There is no verified provider idempotency contract yet.
    const response = await createDiditSession(params);
    if (
      !response ||
      typeof response.session_id !== "string" ||
      !response.session_id.trim() ||
      typeof response.verification_url !== "string" ||
      !response.verification_url.trim()
    )
      throw new Error("Invalid KYC provider response");
    const { data: saved, error: saveError } = await supabase
      .from("kyc_session_attempts")
      .update({
        state: "response_ready",
        provider_response: {
          session_id: response.session_id,
          verification_url: response.verification_url,
          session_token: response.session_token ?? "",
          workflow_id: response.workflow_id ?? null,
          status: response.status ?? null,
        },
        updated_at: new Date().toISOString(),
      })
      .eq("id", reservation.attempt_id)
      .eq("user_id", userId)
      .eq("state", "reserved")
      .select("id")
      .single();
    if (saveError || saved?.id !== reservation.attempt_id)
      throw new Error("Failed to retain KYC provider response; reconciliation required");
  }
  const finalized = await supabase.rpc("finalize_kyc_session_v1", {
    p_user_id: userId,
    p_attempt_id: reservation.attempt_id,
  });
  if (
    finalized.error ||
    !finalized.data ||
    typeof finalized.data !== "object" ||
    Array.isArray(finalized.data)
  )
    throw new Error("Failed to finalize KYC session; retained response can be retried");
  const result = finalized.data as Record<string, unknown>;
  if (result.outcome !== "created" && result.outcome !== "existing")
    throw new Error("KYC session is no longer available");
  return sessionResult(result, result.outcome === "existing" || reservation.outcome === "recover");
}

function sessionResult(result: Record<string, unknown>, isExisting: boolean): CreateSessionResult {
  if (
    typeof result.session_id !== "string" ||
    !result.session_id.trim() ||
    typeof result.verification_url !== "string" ||
    !result.verification_url.trim()
  )
    throw new Error("Invalid persisted KYC session");
  return {
    sessionId: result.session_id,
    verificationUrl: result.verification_url,
    sessionToken: typeof result.session_token === "string" ? result.session_token : "",
    isExisting,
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
