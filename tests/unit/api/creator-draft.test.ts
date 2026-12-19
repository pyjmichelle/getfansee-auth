import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { GET, PUT, DELETE } from "@/app/api/creator/draft/route";
import { HttpError } from "@/lib/http-errors";
import { parseCreatorDraft } from "@/lib/creator-draft";

const { viewer, rpc } = vi.hoisted(() => ({ viewer: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/media-server", () => ({ requireMediaViewer: viewer }));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdminClient: () => ({ rpc }) }));
const owner = "22222222-2222-4222-8222-222222222222";
const version = "55555555-5555-4555-8555-555555555555";
const fields = {
  title: "  private  ",
  content: "",
  visibility: "free",
  priceCents: null,
  previewEnabled: true,
  watermarkEnabled: false,
  tagIds: [version],
};
const saved = { ...fields, version };
function request(method: string, body?: unknown, expected: string | null = owner) {
  return new NextRequest("http://localhost/api/creator/draft", {
    method,
    headers: expected ? { "X-Expected-User-Id": expected } : {},
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
beforeEach(() => {
  rpc.mockReset();
  viewer.mockReset().mockResolvedValue({ user: { id: owner } });
});
it.each([
  ["GET", GET],
  ["PUT", PUT],
  ["DELETE", DELETE],
] as const)(
  "gates %s on creator session and mandatory account binding",
  async (method, handler) => {
    const req = request(method);
    viewer.mockRejectedValueOnce(new HttpError(401, "AUTH", "Unauthorized"));
    expect((await handler(req)).status).toBe(401);
    expect(viewer).toHaveBeenCalledWith(req, true);
    for (const account of [null, "other"]) {
      const result = await handler(request(method, undefined, account));
      expect(result.status).toBe(409);
      expect(result.headers.get("cache-control")).toContain("no-store");
    }
    expect(rpc).not.toHaveBeenCalled();
  }
);
it("reads only the current owner and never caches a saved draft", async () => {
  for (const draft of [null, saved]) {
    rpc.mockResolvedValueOnce({ data: draft });
    const result = await GET(request("GET"));
    expect(result.headers.get("cache-control")).toContain("no-store");
    expect(await result.json()).toEqual({ draft });
    expect(rpc).toHaveBeenLastCalledWith("creator_post_draft", {
      p_owner: owner,
      p_action: "read",
      p_version: null,
      p_payload: null,
    });
  }
});
it.each([null, version])("passes only editor fields and a separate CAS token %s", async (token) => {
  const ppv = { ...fields, visibility: "ppv", priceCents: token ? 125 : null };
  rpc.mockResolvedValueOnce({ data: { ...ppv, version } });
  const result = await PUT(request("PUT", { ...ppv, version: token }));
  expect(await result.json()).toEqual({ draft: { ...ppv, version } });
  expect(rpc).toHaveBeenCalledWith("creator_post_draft", {
    p_owner: owner,
    p_action: "save",
    p_version: token,
    p_payload: ppv,
  });
});
it.each([
  { owner_id: owner },
  { mediaFiles: [] },
  { uploadIds: null },
  { uploadIds: "invalid" },
  { uploadIds: ["invalid"] },
  { uploadIds: [owner, owner] },
  {
    uploadIds: Array.from(
      { length: 11 },
      (_, i) => owner.slice(0, -2) + String(i).padStart(2, "0")
    ),
  },
  { uploadIds: [{ id: version }] },
  { version: "bad" },
  { version: undefined },
  { title: "  " },
  { title: "a".repeat(201) },
  { content: "a".repeat(5001) },
  { content: "a\0" },
  { visibility: "public" },
  { priceCents: 100 },
  { visibility: "ppv", priceCents: 99 },
  { visibility: "ppv", priceCents: 101.5 },
  { visibility: "ppv", priceCents: 2147483648 },
  { tagIds: ["bad"] },
  { tagIds: [version, version] },
  { previewEnabled: 1 },
  { watermarkEnabled: "true" },
])("rejects unsafe fields before saving %#", async (bad) => {
  expect((await PUT(request("PUT", { ...saved, ...bad }))).status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
});
it("fails closed on malformed JSON and server payloads", async () => {
  expect((await PUT(request("PUT", "{"))).status).toBe(400);
  expect(() => parseCreatorDraft({ ...fields, version: null })).toThrow();
  rpc.mockResolvedValueOnce({ data: { ...saved, secret: "internal" } });
  const response = await GET(request("GET"));
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain("internal");
});
it("never deletes without a matching version and a successful receipt", async () => {
  for (const input of [{ version: null }, saved, {}]) {
    expect((await DELETE(request("DELETE", input))).status).toBe(400);
  }
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockResolvedValueOnce({ data: null }).mockResolvedValueOnce({ data: true });
  expect((await DELETE(request("DELETE", { version }))).status).toBe(503);
  expect(await (await DELETE(request("DELETE", { version }))).json()).toEqual({ success: true });
  expect(rpc).toHaveBeenLastCalledWith("creator_post_draft", {
    p_owner: owner,
    p_action: "delete",
    p_version: version,
    p_payload: null,
  });
});
it.each([
  ["GF409", 409],
  ["GF403", 403],
  ["GF422", 422],
  ["other", 503],
] as const)("sanitizes database errors %s", async (code, status) => {
  rpc.mockResolvedValue({ error: { code, message: "sensitive" } });
  for (const result of [
    await PUT(request("PUT", saved)),
    await DELETE(request("DELETE", { version })),
  ]) {
    expect(result.status).toBe(status);
    expect(await result.text()).not.toContain("sensitive");
  }
});

const file = {
  uploadId: owner,
  url: "/api/media/uploads/" + owner,
  type: "image",
  mimeType: "image/jpeg",
  fileSize: 120,
  fileName: "saved.jpg",
};
it("accepts ordered IDs only and returns canonical preview metadata", async () => {
  const second = { ...file, uploadId: version, url: "/api/media/uploads/" + version };
  const mediaFiles = [second, file];
  rpc.mockResolvedValue({ data: { ...saved, mediaFiles } });
  const result = await PUT(request("PUT", { ...saved, uploadIds: [version, owner] }));
  expect(await result.json()).toEqual({ draft: { ...saved, mediaFiles } });
  expect(rpc).toHaveBeenCalledWith("creator_post_draft", {
    p_owner: owner,
    p_action: "save",
    p_version: version,
    p_payload: { ...fields, uploadIds: [version, owner] },
  });
  expect(await (await GET(request("GET"))).json()).toEqual({ draft: { ...saved, mediaFiles } });
});
it.each([
  [file, file],
  [{ ...file, object_path: "private" }],
  [{ ...file, url: "https://external.test/file" }],
  [{ ...file, fileSize: 0 }],
  [{ ...file, type: "video" }],
])("fails closed for unsafe stored attachments %#", async (...mediaFiles) => {
  rpc.mockResolvedValue({ data: { ...saved, mediaFiles } });
  expect((await GET(request("GET"))).status).toBe(503);
});
it("does not acknowledge silently dropped attachments", async () => {
  rpc.mockResolvedValue({ data: saved });
  expect((await PUT(request("PUT", { ...saved, uploadIds: [owner] }))).status).toBe(503);
});
