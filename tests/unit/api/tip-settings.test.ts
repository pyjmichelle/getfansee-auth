import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { DEFAULT_TIP_SETTINGS } from "@/lib/tips";

const mock = vi.hoisted(() => ({ user: vi.fn(), from: vi.fn(), spend: vi.fn() }));
vi.mock("@/lib/auth-server", () => ({ getCurrentUser: mock.user }));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdminClient: () => ({ from: mock.from }) }));
vi.mock("@/lib/constants/alpha", () => ({ isInAppPaymentsEnabled: () => true }));
vi.mock("@/lib/wallet-spend", () => ({ spendWalletOnTip: mock.spend }));
vi.mock("@/lib/compliance/request-geo", () => ({ getRequestGeo: () => null }));
import { GET, PUT } from "@/app/api/creator/tip-settings/route";
import { GET as publicPanel } from "@/app/api/creator/[id]/tip-settings/route";
import { POST } from "@/app/api/tip/route";

const id = "12345678-1234-4567-8123-123456789012";
const request = (method = "GET", expected = id, body: unknown = { enabled: false }) =>
  new NextRequest("https://example.invalid/api/creator/tip-settings", {
    method,
    headers: { "X-Expected-User-Id": expected, "X-Settings-Version": "new" },
    body: method === "GET" ? undefined : JSON.stringify(body),
  });
function query(data: unknown, error: unknown = null) {
  const q = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(),
    insert: vi.fn().mockReturnThis(),
    single: vi.fn(),
    maybeSingle: vi.fn(),
    limit: vi.fn(),
    in: vi.fn(),
  };
  for (const fn of [q.single, q.maybeSingle, q.limit, q.in]) fn.mockResolvedValue({ data, error });
  mock.from.mockReturnValueOnce(q);
  return q;
}
const panel = () => publicPanel(request(), { params: Promise.resolve({ id }) });
beforeEach(() => {
  vi.resetAllMocks();
  mock.user.mockResolvedValue({ id });
});
for (const method of ["GET", "PUT"]) {
  const handler = method === "GET" ? GET : PUT;
  it(method + " denies anonymous and stale sessions before database access", async () => {
    mock.user.mockResolvedValueOnce(null);
    expect((await handler(request(method))).status).toBe(401);
    expect((await handler(request(method, "other"))).status).toBe(409);
    expect(mock.from).not.toHaveBeenCalled();
  });
  it(method + " denies Fan and unavailable role", async () => {
    query({ id, role: "fan" });
    query(null, { message: "sensitive" });
    expect((await handler(request(method))).status).toBe(403);
    expect((await handler(request(method))).status).toBe(503);
    expect(mock.from.mock.calls).toEqual([["profiles"], ["profiles"]]);
  });
}
it("returns defaults only on successful absence", async () => {
  query({ id, role: "creator", is_banned: false, ban_until: null });
  query(null);
  const r = await GET(request());
  expect(await r.json()).toEqual({
    success: true,
    isDefault: true,
    version: "new",
    settings: DEFAULT_TIP_SETTINGS,
  });
  expect(r.headers.get("cache-control")).toContain("no-store");
});
it("preserves disabled settings and scopes reads to the signed-in user", async () => {
  query({ id, role: "creator", is_banned: false, ban_until: null });
  const q = query({ ...DEFAULT_TIP_SETTINGS, enabled: false });
  expect((await (await GET(request())).json()).settings.enabled).toBe(false);
  expect(q.eq).toHaveBeenCalledWith("creator_id", id);
});
it("fails closed on a settings read error", async () => {
  query({ id, role: "creator", is_banned: false, ban_until: null });
  query(null, { message: "sensitive" });
  const r = await GET(request());
  expect(r.status).toBe(503);
  expect(await r.text()).not.toContain("sensitive");
});
it("allows only validated fields and binds the write to the session", async () => {
  query({ id, role: "creator", is_banned: false, ban_until: null });
  const q = query({ enabled: false });
  const r = await PUT(request("PUT", id, { creator_id: "other", enabled: false, role: "creator" }));
  expect(r.status).toBe(200);
  expect(q.insert).toHaveBeenCalledWith({
    creator_id: id,
    enabled: false,
    updated_at: expect.any(String),
  });
});
it.each([
  {},
  [],
  { preset_amounts_cents: [1.5] },
  { goal_target_cents: Number.MAX_SAFE_INTEGER + 1 },
])("rejects invalid or empty changes %j", async (body) => {
  query({ id, role: "creator", is_banned: false, ban_until: null });
  expect((await PUT(request("PUT", id, body))).status).toBe(400);
  expect(mock.from).toHaveBeenCalledTimes(1);
});
it("does not claim success on a zero-row insert", async () => {
  query({ id, role: "creator", is_banned: false, ban_until: null });
  query(null);
  expect((await PUT(request("PUT"))).status).toBe(503);
});
it("does not publish settings when disabled", async () => {
  query({ ...DEFAULT_TIP_SETTINGS, enabled: false, thank_you_message: "private" });
  expect(await (await panel()).json()).toEqual({
    success: true,
    settings: { enabled: false },
    goal: null,
    supporters: [],
  });
});
it("keeps supporter messages private even with a permissive response", async () => {
  query(DEFAULT_TIP_SETTINGS);
  const q = query([{ fan_id: "fan", amount_cents: 100, message: "private" }]);
  query([]);
  const r = await panel();
  expect(r.status).toBe(200);
  expect((await r.clone().json()).supporters).toEqual([
    { display_name: "Supporter", avatar_url: null, relative_time: null },
  ]);
  expect(await r.text()).not.toContain("private");
  expect(q.select.mock.calls[0][0]).not.toContain("message");
});
it("never defaults to public supporters on an unavailable read", async () => {
  query(null, { message: "sensitive" });
  expect((await panel()).status).toBe(503);
  expect(mock.from).toHaveBeenCalledTimes(1);
});
it("does not call spend on a settings error", async () => {
  mock.user.mockResolvedValue({ id: "fan" });
  query(null, { message: "sensitive" });
  const r = await POST(
    request("POST", id, { creatorId: id, amountCents: 100, clientNonce: "unit" })
  );
  expect(r.status).toBe(503);
  expect(mock.spend).not.toHaveBeenCalled();
});

for (const method of ["GET", "PUT"]) {
  it(method + " denies active and uncertain bans", async () => {
    const handler = method === "GET" ? GET : PUT;
    for (const [banned, until, status] of [
      [true, null, 403],
      [false, "2999-01-01", 403],
      [false, "bad", 503],
      [undefined, null, 503],
    ] as const) {
      query({ id, role: "creator", is_banned: banned, ban_until: until });
      expect((await handler(request(method))).status).toBe(status);
    }
  });
}
it("requires a version and never overwrites a competing creation", async () => {
  const profile = { id, role: "creator", is_banned: false, ban_until: null };
  query(profile);
  const r = request("PUT");
  r.headers.delete("X-Settings-Version");
  expect((await PUT(r)).status).toBe(428);
  query(profile);
  query(null, { code: "23505" });
  expect((await PUT(request("PUT"))).status).toBe(409);
});
it("guards updates by both owner and previous version", async () => {
  query({ id, role: "creator", is_banned: false, ban_until: null });
  const q = query(null);
  const r = request("PUT");
  const v = "2026-12-01T00:00:00.000Z";
  r.headers.set("X-Settings-Version", v);
  expect((await PUT(r)).status).toBe(409);
  expect(q.eq.mock.calls).toEqual([
    ["creator_id", id],
    ["updated_at", v],
  ]);
  expect(q.insert).not.toHaveBeenCalled();
});

it.each(["9999", "+275760-09-13T00:00:00.000Z", "2026-12-01T00:00:00"])(
  "rejects malformed timestamps %s",
  async (version) => {
    query({ id, role: "creator", is_banned: false, ban_until: null });
    const r = request("PUT");
    r.headers.set("X-Settings-Version", version);
    expect((await PUT(r)).status).toBe(400);
    expect(mock.from).toHaveBeenCalledTimes(1);
  }
);
