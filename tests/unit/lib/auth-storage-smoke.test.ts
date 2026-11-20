import { describe, expect, it, vi } from "vitest";
import type { createClient } from "@supabase/supabase-js";
import { runAuthStorageSmoke } from "../../../scripts/qa/auth-storage-smoke.mjs";

const ids = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
const config = () => ({
  url: "https://cwrvrqstueecsssqwdys.supabase.co",
  key: "sb_publishable_fixture_only",
  fan: { email: "fan@example.test", password: "fan-fixture-only" },
  creator: { email: "creator@example.test", password: "creator-fixture-only" },
  storageProbe: true,
});
function harness(
  options: {
    leakProfile?: boolean;
    leakObject?: boolean;
    uploadThrows?: boolean;
    badCreatorLogin?: boolean;
    publicObject?: boolean;
    removeFails?: boolean;
  } = {}
) {
  const objects = new Map<string, Uint8Array>();
  const upload = vi.fn();
  const remove = vi.fn();
  const logout = vi.fn(async (_options: { scope: string }) => ({ error: null }));
  let index = 0;
  const factory = vi.fn(() => {
    const actor = index++;
    return {
      auth: {
        signInWithPassword: async () =>
          options.badCreatorLogin && actor === 1
            ? { data: { user: null }, error: {} }
            : { data: { user: { id: ids[actor] } }, error: null },
        getUser: async () => ({ data: { user: { id: ids[actor] } }, error: null }),
        signOut: logout,
      },
      from: () => {
        let target = "";
        const builder = {
          select: () => builder,
          eq: (_key: string, value: string) => {
            target = value;
            return builder;
          },
          single: async () => ({
            data: { id: target, role: actor === 0 ? "fan" : "creator" },
            error: null,
          }),
          then: (resolve: (value: unknown) => unknown) =>
            Promise.resolve({
              data: options.leakProfile ? [{ id: target }] : [],
              error: null,
            }).then(resolve),
        };
        return builder;
      },
      storage: {
        from: () => ({
          upload: async (path: string, bytes: Uint8Array, settings: unknown) => {
            upload(path, settings);
            objects.set(path, Uint8Array.from(bytes));
            if (options.uploadThrows) throw new Error("provider output must never be logged");
            return { error: null };
          },
          download: async (path: string) => {
            const bytes = objects.get(path);
            if (!bytes) return { data: null, error: { statusCode: "404" } };
            if (actor === 0 && !options.leakObject)
              return { data: null, error: { statusCode: "403" } };
            return { data: new Blob([Uint8Array.from(bytes)]), error: null };
          },
          remove: async (paths: string[]) => {
            remove(paths);
            if (options.removeFails) return { error: { statusCode: "503" } };
            for (const path of paths) objects.delete(path);
            return { error: null };
          },
        }),
      },
    };
  });
  const publicFetch = vi.fn(
    async () => new Response(null, { status: options.publicObject ? 200 : 404 })
  );
  const run = (cfg = config()) =>
    runAuthStorageSmoke(
      cfg,
      factory as unknown as typeof createClient,
      publicFetch as typeof fetch
    );
  return { run, objects, factory, upload, remove, logout, publicFetch };
}

describe("controlled test identity and storage smoke", () => {
  it("does not contact any service without all four identity bindings", async () => {
    const h = harness();
    const c = config();
    c.fan.password = "";
    expect((await h.run(c)).status).toBe("BLOCKED");
    expect(h.factory).not.toHaveBeenCalled();
  });
  it.each([
    "https://production.example",
    "https://cwrvrqstueecsssqwdys.supabase.co.attacker.test",
    "http://cwrvrqstueecsssqwdys.supabase.co",
  ])("refuses credentials to unapproved target %s", async (url) => {
    const h = harness();
    expect((await h.run({ ...config(), url })).status).toBe("BLOCKED");
    expect(h.factory).not.toHaveBeenCalled();
  });
  it("rejects privileged keys and duplicate identities before network calls", async () => {
    const h = harness();
    expect((await h.run({ ...config(), key: "sb_secret_fixture_only" })).status).toBe("BLOCKED");
    const c = config();
    c.creator.email = c.fan.email.toUpperCase();
    expect((await h.run(c)).status).toBe("BLOCKED");
    expect(h.factory).not.toHaveBeenCalled();
  });
  it("checks identity and privacy, removes only its exact owned object, and logs out locally", async () => {
    const h = harness();
    const report = await h.run();
    expect(report.status).toBe("PASS");
    const [path, settings] = h.upload.mock.calls[0];
    expect(path).toMatch(new RegExp(`^${ids[1]}/qa-m1-[a-f0-9-]+/probe\\.png$`));
    expect(settings).toEqual({ contentType: "image/png", upsert: false });
    expect(h.remove).toHaveBeenCalledWith([path]);
    expect(h.objects.size).toBe(0);
    expect(h.logout).toHaveBeenCalledTimes(2);
    for (const [args] of h.logout.mock.calls) expect(args).toEqual({ scope: "local" });
    const text = JSON.stringify(report);
    for (const secret of [
      config().key,
      config().fan.email,
      config().fan.password,
      config().creator.password,
    ])
      expect(text).not.toContain(secret);
  });
  it("supports explicit auth-only scope without pretending storage ran", async () => {
    const h = harness();
    const report = await h.run({ ...config(), storageProbe: false });
    expect(report.status).toBe("PASS");
    expect(report.scope).toBe("auth-only");
    expect(report.checks).toContainEqual({
      name: "storage probe not requested",
      status: "NOT RUN",
    });
    expect(h.upload).not.toHaveBeenCalled();
    expect(h.publicFetch).not.toHaveBeenCalled();
  });
  it("fails cross-account profile leakage before any upload", async () => {
    const h = harness({ leakProfile: true });
    expect((await h.run()).status).toBe("FAIL");
    expect(h.upload).not.toHaveBeenCalled();
  });
  it.each([{ leakObject: true }, { publicObject: true }])(
    "fails private object disclosure and still cleans up %j",
    async (options) => {
      const h = harness(options);
      expect((await h.run()).status).toBe("FAIL");
      expect(h.objects.size).toBe(0);
      expect(h.remove).toHaveBeenCalledOnce();
    }
  );
  it("cleans up an uncertain accepted upload without printing provider details", async () => {
    const h = harness({ uploadThrows: true });
    const report = await h.run();
    expect(report.status).toBe("FAIL");
    expect(h.objects.size).toBe(0);
    expect(h.remove).toHaveBeenCalledOnce();
    expect(JSON.stringify(report)).not.toContain("provider output");
  });
  it("never starts storage after a login failure and closes the successful session", async () => {
    const h = harness({ badCreatorLogin: true });
    expect((await h.run()).status).toBe("FAIL");
    expect(h.upload).not.toHaveBeenCalled();
    expect(h.logout).toHaveBeenCalledTimes(1);
  });
  it("reports the exact owned object requiring cleanup when deletion fails", async () => {
    const h = harness({ removeFails: true });
    const report = await h.run();
    expect(report.status).toBe("FAIL");
    expect(report.cleanupRequired).toEqual({
      bucket: "media",
      objectPath: h.upload.mock.calls[0][0],
    });
    expect(h.objects.size).toBe(1);
    expect(h.logout).toHaveBeenCalledTimes(2);
  });
});
