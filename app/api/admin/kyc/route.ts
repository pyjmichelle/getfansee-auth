import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/authz";
import { getKycVerificationsForAdmin } from "@/lib/kyc/kyc-service";
import { kycError, kycJson } from "@/lib/kyc/http";

export async function GET() {
  try {
    await requireAdmin();
    return kycJson({
      verifications: await getKycVerificationsForAdmin(),
      manualReviewAvailable: false,
    });
  } catch (error) {
    return kycError(error);
  }
}

const decisionSchema = z
  .object({
    verificationId: z.string().uuid(),
    approve: z.boolean(),
    reason: z.string().trim().min(1).max(1000).optional(),
  })
  .strict();

/** Temporarily blocked until provider/age policy and atomic approval are implemented. */
export async function PATCH(request: NextRequest) {
  try {
    await requireAdmin();
    const body: unknown = await request.json().catch(() => null);
    if (!decisionSchema.safeParse(body).success) {
      return kycJson({ error: "INVALID_KYC_DECISION", code: "INVALID_KYC_DECISION" }, 400);
    }
    return kycJson(
      {
        error: "KYC_MANUAL_REVIEW_UNAVAILABLE",
        code: "KYC_MANUAL_REVIEW_UNAVAILABLE",
        message: "Manual identity verification review is temporarily unavailable.",
      },
      409
    );
  } catch (error) {
    return kycError(error);
  }
}
