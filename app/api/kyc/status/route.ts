import { requireUser } from "@/lib/authz";
import { getKycStatus } from "@/lib/kyc/kyc-service";
import { kycError, kycJson } from "@/lib/kyc/http";

export async function GET() {
  try {
    const { user } = await requireUser();
    return kycJson({ success: true, ...(await getKycStatus(user.id)) });
  } catch (error) {
    return kycError(error);
  }
}
