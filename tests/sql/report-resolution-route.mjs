// Execute transpiled route with dependency mocks: database failures must never become success.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
const require = createRequire(import.meta.url);
const ts = require(process.env.TYPESCRIPT_MODULE || "typescript");
function load(path, imports) {
  const js = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(
    js,
    {
      exports: mod.exports,
      module: mod,
      require: (name) => {
        if (!(name in imports)) throw Error(name);
        return imports[name];
      },
      console,
    },
    { filename: path }
  );
  return mod.exports;
}
const json = (body, options = {}) => ({ body, status: options.status ?? 200, headers: new Map() });
const { parseReportResolution } = load("lib/report-resolution.ts", {});
const { HttpError, jsonError } = load("lib/http-errors.ts", {
  "next/server": { NextResponse: { json } },
});
let authError = null,
  rpcError = null,
  rpcData = "ok",
  sourceError = null,
  sourceData = [],
  profileError = null,
  profileData = [],
  thrown = false,
  calls = 0;
const user = { id: "00000000-0000-4000-8000-000000000001" };
const api = load("app/api/admin/reports/route.ts", {
  "next/server": { NextResponse: { json } },
  "@/lib/authz": {
    requireAdmin: async () => {
      if (authError) throw authError;
      return { user };
    },
  },
  "@/lib/http-errors": { HttpError, jsonError },
  "@/lib/report-resolution": { parseReportResolution },
  "@/lib/supabase-admin": {
    getSupabaseAdminClient: () => {
      if (thrown) throw Error("database");
      return {
        rpc: async (name, args) => {
          calls++;
          assert.equal(name, "resolve_report_atomic");
          assert.equal(args.p_actor_id, user.id);
          return { data: rpcData, error: rpcError };
        },
        from: (table) => ({
          select: () =>
            table === "reports"
              ? {
                  eq: () => ({ order: async () => ({ data: sourceData, error: sourceError }) }),
                }
              : { in: async () => ({ data: profileData, error: profileError }) },
        }),
      };
    },
  },
});
let checks = 0;
const eq = (a, b) => {
  assert.deepEqual(a, b);
  checks++;
};
const input = { reportId: user.id, action: "delete" };
const patch = (body) => api.PATCH({ json: async () => body });
for (const invalid of [
  null,
  [],
  {},
  "bad",
  { ...input, reportId: "bad" },
  { ...input, action: "other" },
  { ...input, notes: null },
  { ...input, notes: 2 },
  { ...input, notes: "x".repeat(2001) },
  { ...input, extra: 1 },
])
  eq((await patch(invalid)).status, 400);
eq(calls, 0);
eq(
  (
    await api.PATCH({
      json: async () => {
        throw new SyntaxError("bad");
      },
    })
  ).status,
  400
);
eq((await patch({ ...input, notes: "x".repeat(2000) })).status, 200);
for (const [data, status] of [
  ["ok", 200],
  ["invalid", 400],
  ["forbidden", 403],
  ["not_found", 404],
  ["conflict", 409],
  [null, 503],
  ["unknown", 503],
]) {
  rpcData = data;
  const result = await patch(input);
  eq(result.status, status);
  eq(result.headers.get("Cache-Control"), "private, no-store");
  eq(result.headers.get("Vary"), "Cookie");
  if (status === 200) eq(result.body.success, true);
}
rpcError = { code: "PGRST202" };
eq((await patch(input)).status, 503);
rpcError = null;
for (const status of [401, 403]) {
  authError = new HttpError(status, "AUTH", "denied");
  eq((await patch(input)).status, status);
  eq((await api.GET({})).status, status);
}
authError = null;
sourceError = { code: "XX000" };
eq((await api.GET({})).status, 503);
sourceError = null;
sourceData = null;
eq((await api.GET({})).status, 503);
sourceData = [];
eq((await api.GET({})).body.reports.length, 0);
sourceData = [{ id: user.id, reporter_id: user.id }];
profileData = [{ id: user.id, display_name: "Reporter", avatar_url: null }];
eq((await api.GET({})).body.reports[0].reporter.display_name, "Reporter");
profileError = { code: "XX000" };
eq((await api.GET({})).status, 503);
profileError = null;
profileData = null;
eq((await api.GET({})).status, 503);
profileData = [];
eq((await api.GET({})).body.reports[0].reporter, undefined);
thrown = true;
eq((await patch(input)).status, 503);
eq((await api.GET({})).status, 503);
console.log(`PASS report route contract (${checks} checks)`);
