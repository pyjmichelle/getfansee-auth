import { requireUser } from "@/lib/authz";
import { getKycVerification } from "@/lib/kyc/kyc-service";
import { kycError, kycJson } from "@/lib/kyc/http";

export async function GET() {
  try {
    const { user } = await requireUser();
    return kycJson({ verification: await getKycVerification(user.id) });
  } catch (error) {
    return kycError(error);
  }
}
