import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const owner = "11111111-1111-4111-8111-111111111111";
const id = "22222222-2222-4222-8222-222222222222";
const state = vi.hoisted(() => ({
  user: "11111111-1111-4111-8111-111111111111" as string | null,
  row: null as Record<string, unknown> | null,
  profile: {} as Record<string, unknown>,
  size: 5,
  mime: "image/jpeg",
  fail: "",
  cas: true,
  removed: [] as string[],
  inserted: null as Record<string, unknown> | null,
}));
vi.mock("@/lib/auth-server", () => ({
  getCurrentUser: async () => (state.user ? { id: state.user } : null),
}));
vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdminClient: () => ({
    from: (table: string) => {
      let write = "";
      let values: Record<string, unknown> = {};
      const result = () => {
        if (state.fail === table)
          return { data: null, error: { message: "private provider failure" } };
        if (table === "profiles") return { data: state.profile, error: null };
        if (write === "insert") {
          state.inserted = values;
          return { data: null, error: null };
        }
        if (write === "update") {
          if (!state.cas) return { data: [], error: null };
          if (state.row) Object.assign(state.row, values);
          return { data: [{ id: state.row?.id }], error: null };
        }
        if (write === "delete") {
          state.row = null;
          return { data: null, error: null };
        }
        return { data: state.row, error: null };
      };
      const q = {
        select: () => q,
        eq: () => q,
        in: () => q,
        insert: (v: Record<string, unknown>) => {
          write = "insert";
          values = v;
          return q;
        },
        update: (v: Record<string, unknown>) => {
          write = "update";
          values = v;
          return q;
        },
        delete: () => {
          write = "delete";
          return q;
        },
        single: async () => result(),
        maybeSingle: async () => result(),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve),
      };
      return q;
    },
    storage: {
      from: () => ({
        createSignedUploadUrl: async () => ({ data: { token: "upload-only-secret" }, error: null }),
        info: async () => ({
          data: { size: state.size, contentType: state.mime },
          error: state.fail === "info" ? {} : null,
        }),
        remove: async (paths: string[]) => {
          state.removed.push(...paths);
          return { error: state.fail === "remove" ? {} : null };
        },
      }),
    },
  }),
}));
import { POST as ticket } from "@/app/api/media/uploads/route";
import {
  POST as complete,
  GET as preview,
  DELETE as abandon,
} from "@/app/api/media/uploads/[id]/route";
const request = (method: string, body?: unknown) =>
  new NextRequest("https://app.test/api/media/uploads", {
    method,
    ...(body
      ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
      : {}),
  });
const context = { params: Promise.resolve({ id }) };
beforeEach(() => {
  state.user = owner;
  state.profile = { id: owner, role: "creator", is_banned: false, age_verified: false };
  state.row = {
    id,
    owner_id: owner,
    object_path: `${owner}/pending/${id}/source.jpg`,
    storage_bucket: "media",
    file_name: "a.jpg",
    file_size: 5,
    mime_type: "image/jpeg",
    state: "pending",
    expires_at: new Date(Date.now() + 60000).toISOString(),
  };
  state.size = 5;
  state.mime = "image/jpeg";
  state.fail = "";
  state.cas = true;
  state.removed = [];
  state.inserted = null;
  vi.stubEnv("AGE_ASSURANCE_ENABLED", "false");
});
describe("trusted media uploads", () => {
  it("server chooses canonical owner locator and only returns upload-only ticket", async () => {
    const r = await ticket(
      request("POST", {
        fileName: "a.jpg",
        fileSize: 5,
        mimeType: "image/jpeg",
        object_path: "other/object",
      })
    );
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.path).toBe(`${owner}/pending/${body.uploadId}/source.jpg`);
    expect(body.token).toBe("upload-only-secret");
    expect(body.url).toBeUndefined();
    expect(state.inserted?.object_path).toBe(body.path);
  });
  it.each(["fan", "banned", "missing profile", "sourcefailure"])(
    "refuses %s before minting a ticket",
    async (scenario) => {
      if (scenario === "fan") state.profile.role = "fan";
      if (scenario === "banned") state.profile.is_banned = true;
      if (scenario === "missing profile") state.profile = {};
      if (scenario === "sourcefailure") state.fail = "profiles";
      expect(
        (await ticket(request("POST", { fileName: "a.jpg", fileSize: 5, mimeType: "image/jpeg" })))
          .status
      ).toBeGreaterThanOrEqual(400);
      expect(state.inserted).toBeNull();
    }
  );
  it("requires actual object metadata before ready preview DTO", async () => {
    let response = await complete(request("POST"), context);
    expect(response.status).toBe(200);
    const media = (await response.json()).media;
    expect(media).toEqual({
      uploadId: id,
      url: `/api/media/uploads/${id}`,
      type: "image",
      fileName: "a.jpg",
      fileSize: 5,
      mimeType: "image/jpeg",
    });
    expect(JSON.stringify(media)).not.toContain("source.jpg");
    state.size = 6;
    response = await complete(request("POST"), context);
    expect(response.status).toBe(400);
    state.size = 5;
    state.mime = "video/mp4";
    expect((await complete(request("POST"), context)).status).toBe(400);
  });
  it("closes missing schema/object and concurrent attachment during completion", async () => {
    for (const fail of ["media_uploads", "info"]) {
      state.fail = fail;
      expect((await complete(request("POST"), context)).status).toBe(503);
    }
    state.fail = "";
    state.cas = false;
    expect((await complete(request("POST"), context)).status).toBe(404);
  });
  it("attached upload cannot use owner preview, completion or abandonment shortcuts", async () => {
    state.row!.state = "attached";
    expect((await preview(request("GET"), context)).status).toBe(404);
    expect((await complete(request("POST"), context)).status).toBe(404);
    expect((await abandon(request("DELETE"), context)).status).toBe(404);
    expect(state.removed).toEqual([]);
  });
  it("abandon fences attachment and supports retry after Storage failure", async () => {
    state.fail = "remove";
    expect((await abandon(request("DELETE"), context)).status).toBe(503);
    expect(state.row!.state).toBe("deleting");
    expect((await complete(request("POST"), context)).status).toBe(404);
    state.fail = "";
    expect((await abandon(request("DELETE"), context)).status).toBe(200);
    expect(state.row).toBeNull();
  });
  it("rejects cross-owner canonical path and expired ticket", async () => {
    state.row!.object_path = `${id}/pending/${id}/source.jpg`;
    expect((await complete(request("POST"), context)).status).toBe(404);
    state.row!.object_path = `${owner}/pending/${id}/source.jpg`;
    state.row!.expires_at = new Date(0).toISOString();
    expect((await complete(request("POST"), context)).status).toBe(404);
  });
});
