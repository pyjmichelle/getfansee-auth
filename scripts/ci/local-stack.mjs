import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, readFileSync, readdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { buildEmptySchemaBootstrap } from "../ops/build-empty-schema-bootstrap.mjs";

export function localEnvironment(status) {
  if (
    status.API_URL !== "http://127.0.0.1:54321" ||
    status.DB_URL !== "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
  )
    throw new Error("BLOCKED: expected isolated local Supabase API and database");
  for (const [role, key] of [
    ["anon", status.ANON_KEY],
    ["service_role", status.SERVICE_ROLE_KEY],
  ]) {
    if (typeof key !== "string" || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(key))
      throw new Error("Missing local JWT");
    const claims = JSON.parse(Buffer.from(key.split(".")[1], "base64url"));
    if (claims.role !== role || claims.ref) throw new Error("Unexpected local JWT claims");
  }
  return {
    NEXT_PUBLIC_SUPABASE_URL: status.API_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: status.ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: status.SERVICE_ROLE_KEY,
  };
}

export function upgrades() {
  return readdirSync("migrations")
    .filter((file) => /^\d{14}_.*\.sql$/.test(file))
    .sort();
}

function sql(input) {
  execFileSync(
    "docker",
    [
      "exec",
      "-i",
      "supabase_db_gfs-ci",
      "psql",
      "-X",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
    ],
    { input, stdio: ["pipe", "ignore", "inherit"] }
  );
}

async function main() {
  const status = JSON.parse(
    execFileSync("supabase", ["status", "-o", "json"], {
      cwd: process.env.RUNNER_TEMP + "/gfs-ci",
      encoding: "utf8",
    })
  );
  const env = localEnvironment(status);
  for (const key of [status.ANON_KEY, status.SERVICE_ROLE_KEY]) console.log("::add-mask::" + key);
  const plan = buildEmptySchemaBootstrap();
  sql(plan.sql);
  console.log("PASS empty schema replay", plan.entries.length);
  const client = (key) =>
    createClient(status.API_URL, key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (url, init) => fetch(url, { ...init, redirect: "error" }) },
    });
  const admin = client(status.SERVICE_ROLE_KEY);
  const credentials = { email: "upgrade@example.com", password: randomUUID() };
  const { data, error } = await admin.auth.admin.createUser({
    ...credentials,
    email_confirm: true,
  });
  if (error || !data.user) throw new Error("Local Auth provisioning failed");
  const id = data.user.id;
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error("Invalid Auth id");
  sql(
    `INSERT INTO public.profiles(id,email,display_name,username,role) VALUES ('${id}','upgrade@example.com','Upgrade','qa_upgrade','fan') ON CONFLICT(id) DO UPDATE SET display_name='Upgrade';`
  );
  for (const file of upgrades()) {
    sql(readFileSync("migrations/" + file));
    console.log("Applied", file);
  }
  sql(`DO $$ BEGIN IF NOT EXISTS(SELECT FROM public.profiles WHERE id='${id}' AND display_name='Upgrade') THEN RAISE EXCEPTION 'Upgrade lost profile'; END IF; END $$;
    NOTIFY pgrst, 'reload schema';`);
  const session = await client(status.ANON_KEY).auth.signInWithPassword(credentials);
  if (session.error || session.data.user?.id !== id) throw new Error("Local Auth sign-in failed");
  console.log("PASS existing profile upgrade and Auth");
  const bucket = admin.storage.from("media");
  const path = id + "/probe.png";
  const payload = Buffer.from("synthetic CI object");
  if ((await bucket.upload(path, payload, { contentType: "image/png" })).error)
    throw new Error("Private upload failed");
  const read = await bucket.download(path);
  if (read.error || !payload.equals(Buffer.from(await read.data.arrayBuffer())))
    throw new Error("Private read failed");
  const response = await fetch(bucket.getPublicUrl(path).data.publicUrl, { redirect: "error" });
  if (![400, 403, 404].includes(response.status)) throw new Error("Expected private object denial");
  if ((await bucket.remove([path])).error) throw new Error("Private cleanup failed");
  console.log("PASS private Storage round trip and public denial");
  for (const [name, value] of Object.entries(env))
    appendFileSync(process.env.GITHUB_ENV, name + "=" + value + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
