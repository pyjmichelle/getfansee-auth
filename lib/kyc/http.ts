import { NextResponse } from "next/server";
import { HttpError } from "@/lib/http-errors";

export function kycJson(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store", Vary: "Cookie" },
  });
}

/** Only explicitly typed client/auth failures are safe to expose. */
export function kycError(error: unknown) {
  if (error instanceof HttpError && error.status < 500) {
    return kycJson(error.toJSON(), error.status);
  }
  return kycJson(
    {
      success: false,
      error: "KYC_SERVICE_UNAVAILABLE",
      code: "KYC_SERVICE_UNAVAILABLE",
      message: "Identity verification is temporarily unavailable. Please try again later.",
    },
    503
  );
}
