import { NextResponse } from "next/server";
import { HttpError } from "./http-errors";

export const PRIVATE_MEDIA_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  Vary: "Cookie",
  "X-Content-Type-Options": "nosniff",
};
export const unavailable = () =>
  new HttpError(503, "MEDIA_UNAVAILABLE", "Media temporarily unavailable");
export const denied = () => new HttpError(404, "MEDIA_NOT_FOUND", "Media unavailable");
export function mediaError(error: unknown): NextResponse {
  const safe =
    error instanceof HttpError
      ? error
      : error instanceof SyntaxError
        ? new HttpError(400, "INVALID_JSON", "Invalid request")
        : unavailable();
  return NextResponse.json(
    { success: false, error: safe.message, code: safe.code },
    { status: safe.status, headers: PRIVATE_MEDIA_HEADERS }
  );
}
export function privateMediaJson(body: unknown, init?: ResponseInit): NextResponse {
  const headers = new Headers(init?.headers);
  for (const [key, value] of Object.entries(PRIVATE_MEDIA_HEADERS)) headers.set(key, value);
  return NextResponse.json(body, { ...init, headers });
}
