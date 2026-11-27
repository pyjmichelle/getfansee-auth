import { NextRequest } from "next/server";
import { authorizeAttachedMedia, mediaError, streamPrivateMedia } from "@/lib/media-server";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const locator = await authorizeAttachedMedia((await params).id, request);
    return await streamPrivateMedia(request, locator.path, locator.mime, locator.size);
  } catch (error) {
    return mediaError(error);
  }
}
export const HEAD = GET;
