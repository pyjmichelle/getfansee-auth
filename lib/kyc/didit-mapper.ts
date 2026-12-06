/**
 * Didit External Status -> GetFanSee Internal Status Mapper
 *
 * Didit v3 session statuses:
 *   Not Started | In Progress | In Review | Approved | Declined | Abandoned | Expired
 *
 * All mapping logic is centralized here; no raw Didit statuses
 * should leak into business logic or UI code.
 */

import { KYC_STATUS, type KycStatus } from "./kyc-status";

/**
 * Known Didit v3 session statuses (case-sensitive as returned by API)
 */
export type DiditSessionStatus =
  | "Not Started"
  | "In Progress"
  | "In Review"
  | "Approved"
  | "Declined"
  | "Abandoned"
  | "Expired";

const DIDIT_TO_INTERNAL: Record<DiditSessionStatus, KycStatus> = {
  "Not Started": KYC_STATUS.INITIATED,
  "In Progress": KYC_STATUS.IN_PROGRESS,
  "In Review": KYC_STATUS.SUBMITTED,
  Approved: KYC_STATUS.APPROVED,
  Declined: KYC_STATUS.DECLINED,
  Abandoned: KYC_STATUS.EXPIRED,
  Expired: KYC_STATUS.EXPIRED,
};

/**
 * Map a Didit external status string to our internal KYC status.
 * Returns KYC_STATUS.ERROR for unrecognized values.
 */
export function mapDiditStatus(externalStatus: string): KycStatus {
  return DIDIT_TO_INTERNAL[externalStatus as DiditSessionStatus] ?? KYC_STATUS.ERROR;
}

/**
 * Didit v3 webhook event types we handle
 */
export type DiditWebhookType =
  | "status.updated"
  | "data.updated"
  | "user.status.updated"
  | "user.data.updated";

/**
 * Shape of a Didit v3 webhook payload (fields we consume)
 */
export interface DiditWebhookPayload {
  session_id: string;
  status: string;
  webhook_type: string;
  vendor_data?: string;
  workflow_id?: string;
  metadata?: Record<string, unknown>;
  decision?: DiditDecision;
  event_id?: string;
  timestamp?: number;
  created_at?: number;
}

export interface DiditDecision {
  status: string;
  id_verifications?: unknown[];
  liveness_checks?: unknown[];
  face_matches?: unknown[];
  aml_screenings?: unknown[];
  [key: string]: unknown;
}

/**
 * Shape of a Didit v3 create-session response
 */
export interface DiditCreateSessionResponse {
  session_id: string;
  session_number?: number;
  session_token: string;
  verification_url: string;
  vendor_data?: string;
  metadata?: Record<string, unknown>;
  status: string;
  workflow_id: string;
  callback?: string;
}

/** Conservative identity-only transitions. Terminal facts are immutable for
 * this session. Any reconsideration requires a separately reviewed policy. */
const TRANSITIONS: Partial<Record<KycStatus, readonly KycStatus[]>> = {
  [KYC_STATUS.INITIATED]: [
    KYC_STATUS.IN_PROGRESS,
    KYC_STATUS.SUBMITTED,
    KYC_STATUS.APPROVED,
    KYC_STATUS.DECLINED,
    KYC_STATUS.EXPIRED,
  ],
  [KYC_STATUS.IN_PROGRESS]: [
    KYC_STATUS.SUBMITTED,
    KYC_STATUS.APPROVED,
    KYC_STATUS.DECLINED,
    KYC_STATUS.EXPIRED,
  ],
  [KYC_STATUS.SUBMITTED]: [KYC_STATUS.APPROVED, KYC_STATUS.DECLINED, KYC_STATUS.EXPIRED],
};

export function shouldTransition(currentStatus: KycStatus, newStatus: KycStatus): boolean {
  return TRANSITIONS[currentStatus]?.includes(newStatus) ?? false;
}
