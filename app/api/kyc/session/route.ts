import { requireUser } from "@/lib/authz";
import { createOrResumeSession } from "@/lib/kyc/kyc-service";
import { kycError, kycJson } from "@/lib/kyc/http";
import { env } from "@/lib/env";

export async function POST() {
  try {
    const { user, profile } = await requireUser();
    const appUrl = env.NEXT_PUBLIC_APP_URL || env.NEXT_PUBLIC_BASE_URL || "http://localhost:3000";
    const result = await createOrResumeSession(
      user.id,
      `${appUrl}/creator/upgrade/kyc?verified=1`,
      profile.email
    );
    return kycJson({
      success: true,
      sessionId: result.sessionId,
      verificationUrl: result.verificationUrl,
      isExisting: result.isExisting,
    });
  } catch (error) {
    return kycError(error);
  }
}
