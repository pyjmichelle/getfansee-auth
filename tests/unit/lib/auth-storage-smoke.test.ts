import { describe, expect, it, vi } from "vitest";
import type { createClient } from "@supabase/supabase-js";
import { runAuthStorageSmoke } from "../../../scripts/qa/auth-storage-smoke.mjs";

const ids = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
const config = () => ({
  url: "https://cwrvrqstueecsssqwdys.supabase.co",
  key: "sb_publishable_fixture_only",
  fan: { email: "fan@example.test", password: "fan-fixture-only" },
  creator: { email: "creator@example.test", password: "creator-fixture-only" },
  storageProbe: false,
});
function harness(
  options: {
    leakProfile?: boolean;
    profileError?: boolean;
    badCreatorLogin?: boolean;
    badVerifiedIdentity?: boolean;
    confirmation?: unknown;
    wrongCreatorRole?: boolean;
    logoutFails?: boolean;
    getUserThrows?: boolean;
  } = {}
) {
  const storage = vi.fn(() => {
    throw new Error("direct storage must not be contacted");
  });
  const logout = vi.fn(async (_options: { scope: string }) => ({
    error: options.logoutFails ? {} : null,
  }));
  let index = 0;
  const factory = vi.fn(() => {
    const actor = index++;
    return {
      auth: {
        signInWithPassword: async () =>
          options.badCreatorLogin && actor === 1
            ? { data: { user: null }, error: {} }
            : { data: { user: { id: ids[actor] } }, error: null },
        getUser: async () => {
          if (options.getUserThrows) throw new Error("secret provider output");
          return {
            data: {
              user: {
                id: options.badVerifiedIdentity ? ids[1 - actor] : ids[actor],
                email_confirmed_at:
                  "confirmation" in options ? options.confirmation : "2026-12-01T00:00:00Z",
              },
            },
            error: null,
          };
        },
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
            data: {
              id: target,
              role: actor === 0 || options.wrongCreatorRole ? "fan" : "creator",
            },
            error: null,
          }),
          then: (resolve: (value: unknown) => unknown) =>
            Promise.resolve({
              data: options.leakProfile ? [{ id: target }] : [],
              error: options.profileError ? {} : null,
            }).then(resolve),
        };
        return builder;
      },
      storage: { from: storage },
    };
  });
  const run = (cfg = config()) =>
    runAuthStorageSmoke(cfg, factory as unknown as typeof createClient);
  return { run, factory, storage, logout };
}

describe("controlled test identity smoke after private media migration", () => {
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
  it("blocks the retired direct Storage probe before login or object creation", async () => {
    const h = harness();
    const report = await h.run({ ...config(), storageProbe: true });
    expect(report.status).toBe("BLOCKED");
    expect(report.scope).toBe("private-media-gateway");
    expect(report.checks).toContainEqual({
      name: "legacy direct Storage probe retired; private media requires the API publishing/access lifecycle probe",
      status: "BLOCKED",
    });
    expect(h.factory).not.toHaveBeenCalled();
    expect(h.storage).not.toHaveBeenCalled();
  });
  it("checks verified identities, actual roles and privacy, then closes only these sessions", async () => {
    const h = harness();
    const report = await h.run();
    expect(report.status).toBe("PASS");
    expect(report.scope).toBe("auth-only");
    expect(report.checks).toContainEqual({
      name: "private media API/Storage lifecycle",
      status: "NOT RUN",
    });
    expect(h.storage).not.toHaveBeenCalled();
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
  it.each([null, undefined, "", "invalid", true])(
    "fails missing or malformed Auth email confirmation %s",
    async (confirmation) => {
      const h = harness({ confirmation });
      const report = await h.run();
      expect(report.status).toBe("FAIL");
      expect(report.checks).toContainEqual({
        name: "fan email confirmation recorded by Auth",
        status: "FAIL",
      });
      expect(h.logout).toHaveBeenCalledTimes(1);
      expect(h.storage).not.toHaveBeenCalled();
    }
  );
  it.each([{ leakProfile: true }, { profileError: true }])(
    "fails profile leakage or inconclusive private profile query %j",
    async (options) => {
      const h = harness(options);
      expect((await h.run()).status).toBe("FAIL");
      expect(h.storage).not.toHaveBeenCalled();
      expect(h.logout).toHaveBeenCalledTimes(2);
    }
  );
  it("does not infer Creator role from the test account label", async () => {
    const h = harness({ wrongCreatorRole: true });
    expect((await h.run()).status).toBe("FAIL");
    expect(h.logout).toHaveBeenCalledTimes(2);
  });
  it("rejects a different server-verified identity and closes the new session", async () => {
    const h = harness({ badVerifiedIdentity: true });
    expect((await h.run()).status).toBe("FAIL");
    expect(h.logout).toHaveBeenCalledTimes(1);
  });
  it("closes the successful session when the second login fails", async () => {
    const h = harness({ badCreatorLogin: true });
    expect((await h.run()).status).toBe("FAIL");
    expect(h.logout).toHaveBeenCalledTimes(1);
    expect(h.storage).not.toHaveBeenCalled();
  });
  it("fails logout errors rather than claiming clean session disposal", async () => {
    const h = harness({ logoutFails: true });
    expect((await h.run()).status).toBe("FAIL");
  });
  it("suppresses provider details after a transport exception and still closes the session", async () => {
    const h = harness({ getUserThrows: true });
    const report = await h.run();
    expect(report.status).toBe("FAIL");
    expect(h.logout).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(report)).not.toContain("secret provider output");
  });
});
