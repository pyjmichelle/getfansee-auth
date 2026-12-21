import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { HttpError } from "@/lib/http-errors";
import { POST } from "@/app/api/posts/[id]/archive/route";
const { viewer, rpc } = vi.hoisted(() => ({ viewer: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/media-server", () => ({ requireMediaViewer: viewer }));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdminClient: () => ({ rpc }) }));
const id = "ac920f08-5eac-4fb8-9741-f60b4cbec3ec";
const version = "ad920f08-5eac-4fb8-9741-f60b4cbec3ec";
const nextVersion = "ae920f08-5eac-4fb8-9741-f60b4cbec3ec";
const command = { action: "archive", version };
const archived_at = "2026-12-21T01:24:12.657433+00:00";
function send(body: unknown = command, expected = "creator", post = id) {
  const req = new NextRequest("https://app.test/api/posts/" + post + "/archive", {
    method: "POST",
    headers: expected ? { "X-Expected-User-Id": expected } : {},
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return POST(req, { params: Promise.resolve({ id: post }) });
}
beforeEach(() => {
  viewer.mockReset().mockResolvedValue({ user: { id: "creator" } });
  rpc.mockReset();
});
describe("creator archive route", () => {
  it.each(["archive", "restore"])(
    "validates a fresh %s receipt before responding",
    async (action) => {
      const receipt = {
        archive_version: nextVersion,
        archived_at: action === "archive" ? archived_at : null,
      };
      rpc.mockResolvedValue({ data: { ...receipt, private_id: "secret", success: false } });
      const response = await send({ action, version });
      expect(viewer).toHaveBeenCalledWith(expect.any(NextRequest), true);
      expect(rpc).toHaveBeenCalledExactlyOnceWith("set_post_archive", {
        p_owner: "creator",
        p_post: id,
        p_version: version,
        p_action: action,
      });
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(await response.json()).toEqual({ success: true, ...receipt });
    }
  );
  it.each([401, 403, 404, 451])("preserves live viewer refusal %s", async (status) => {
    viewer.mockRejectedValue(new HttpError(status, "DENIED", "Unavailable"));
    expect((await send()).status).toBe(status);
    expect(rpc).not.toHaveBeenCalled();
  });
  it.each(["", "other"])("requires the same live account %s", async (expected) => {
    expect((await send(command, expected)).status).toBe(409);
    expect(rpc).not.toHaveBeenCalled();
  });
  it.each([
    "{",
    null,
    {},
    { action: "delete", version },
    { action: "archive", version: "bad" },
    { ...command, owner: "spoof" },
    { ...command, archived_at },
  ])("refuses malformed payload %j", async (body) => {
    expect((await send(body)).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("refuses malformed post ids", async () => {
    expect((await send(command, "creator", "bad")).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it.each([
    ["GF404", 404],
    ["GF409", 409],
    ["XX000", 503],
  ] as const)("maps database refusal %s privately", async (code, status) => {
    rpc.mockResolvedValue({ error: { code, message: "database secret" } });
    const response = await send();
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.text()).not.toContain("database secret");
  });
  it.each([
    null,
    {},
    { archive_version: version, archived_at },
    { archive_version: nextVersion, archived_at: null },
    { archive_version: nextVersion, archived_at: "invalid" },
  ])("fails closed on ambiguous receipt %j", async (data) => {
    rpc.mockResolvedValue({ data });
    expect((await send()).status).toBe(503);
  });
});
