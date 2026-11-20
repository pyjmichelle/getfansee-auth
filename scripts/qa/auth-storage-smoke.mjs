#!/usr/bin/env node
// Existing test identities only. No signup, admin key, dotenv, SQL, or money APIs.
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

const QA_URL = "https://cwrvrqstueecsssqwdys.supabase.co";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
  "base64"
);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function missingObject(error) {
  if (!error) return false;
  const status = Number(error.statusCode ?? error.status);
  return (
    status === 404 ||
    (status === 400 && ["Object not found", "The resource was not found"].includes(error.message))
  );
}

export function configFromEnvironment(env = process.env, storageProbe = false) {
  return {
    url: env.GETFANSEE_QA_SUPABASE_URL || QA_URL,
    key: env.GETFANSEE_QA_PUBLISHABLE_KEY,
    fan: { email: env.GETFANSEE_QA_FAN_EMAIL, password: env.GETFANSEE_QA_FAN_PASSWORD },
    creator: { email: env.GETFANSEE_QA_CREATOR_EMAIL, password: env.GETFANSEE_QA_CREATOR_PASSWORD },
    storageProbe,
  };
}

export async function runAuthStorageSmoke(config, factory = createClient, publicFetch = fetch) {
  const checks = [];
  let cleanupRequired;
  const result = (status) => ({
    scope: config.storageProbe ? "auth-and-storage" : "auth-only",
    status,
    checks,
    ...(cleanupRequired ? { cleanupRequired } : {}),
  });
  const record = (name, ok) => {
    checks.push({ name, status: ok ? "PASS" : "FAIL" });
    return ok;
  };
  // Restrict the existing nonproduction target. Never send credentials to arbitrary URLs.
  if (config.url !== QA_URL || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(config.key || "")) {
    checks.push({ name: "approved staging target and publishable client key", status: "BLOCKED" });
    return result("BLOCKED");
  }
  if (
    ![
      config.fan?.email,
      config.fan?.password,
      config.creator?.email,
      config.creator?.password,
    ].every((s) => typeof s === "string" && s.trim())
  ) {
    checks.push({ name: "four controlled test identity bindings required", status: "BLOCKED" });
    return result("BLOCKED");
  }
  if (config.fan.email.trim().toLowerCase() === config.creator.email.trim().toLowerCase()) {
    checks.push({ name: "distinct test identities required", status: "BLOCKED" });
    return result("BLOCKED");
  }
  const signedIn = [];
  let creatorClient;
  let path;
  let uploadAttempted = false;
  try {
    const identities = [];
    for (const role of ["fan", "creator"]) {
      const client = factory(config.url, config.key, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      });
      const login = await client.auth.signInWithPassword(config[role]);
      if (!record(`${role} password login`, !login.error && uuid.test(login.data?.user?.id || "")))
        break;
      signedIn.push(client);
      const verified = await client.auth.getUser();
      const id = login.data.user.id;
      if (
        !record(
          `${role} server-verified identity`,
          !verified.error && verified.data?.user?.id === id
        )
      )
        break;
      const profile = await client.from("profiles").select("id, role").eq("id", id).single();
      if (
        !record(
          `${role} own profile and expected role`,
          !profile.error && profile.data?.id === id && profile.data?.role === role
        )
      )
        break;
      identities.push({ client, id });
    }
    if (
      identities.length === 2 &&
      record("distinct authenticated actors", identities[0].id !== identities[1].id)
    ) {
      for (let i = 0; i < 2; i++) {
        const peer = await identities[i].client
          .from("profiles")
          .select("id")
          .eq("id", identities[1 - i].id);
        record(
          `${i === 0 ? "fan" : "creator"} cannot read peer private profile`,
          !peer.error && Array.isArray(peer.data) && peer.data.length === 0
        );
      }
      if (config.storageProbe && !checks.some((c) => c.status === "FAIL")) {
        creatorClient = identities[1].client;
        path = `${identities[1].id}/qa-m1-${randomUUID()}/probe.png`;
        const storage = creatorClient.storage.from("media");
        uploadAttempted = true;
        const upload = await storage.upload(path, PNG, { contentType: "image/png", upsert: false });
        if (record("creator uploads only a new owned synthetic object", !upload.error)) {
          const own = await storage.download(path);
          record(
            "creator reads own synthetic object",
            !own.error && own.data && Buffer.from(await own.data.arrayBuffer()).equals(PNG)
          );
          const peer = await identities[0].client.storage.from("media").download(path);
          record(
            "fan cannot read creator private object",
            !!peer.error &&
              (Number(peer.error.statusCode ?? peer.error.status) === 403 ||
                missingObject(peer.error))
          );
          const publicUrl = `${config.url}/storage/v1/object/public/media/${path}`;
          const anonymous = await publicFetch(publicUrl, {
            redirect: "error",
            signal: AbortSignal.timeout(10000),
          });
          record(
            "anonymous public URL cannot serve private object",
            [400, 403, 404].includes(anonymous.status)
          );
        }
      } else if (!config.storageProbe) {
        checks.push({ name: "storage probe not requested", status: "NOT RUN" });
      }
    }
  } catch {
    // Never print provider errors, request bodies, tokens, emails, or passwords.
    record("requested test flow completed without transport exception", false);
  } finally {
    if (uploadAttempted && creatorClient && path) {
      cleanupRequired = { bucket: "media", objectPath: path };
      try {
        const removal = await creatorClient.storage.from("media").remove([path]);
        const absent = await creatorClient.storage.from("media").download(path);
        if (
          record(
            "exact owned object cleanup confirmed",
            !removal.error && !!absent.error && missingObject(absent.error)
          )
        )
          cleanupRequired = undefined;
      } catch {
        record("exact owned object cleanup confirmed", false);
      }
    }
    for (const client of signedIn) {
      try {
        const logout = await client.auth.signOut({ scope: "local" });
        record("close only this newly created test session", !logout.error);
      } catch {
        record("close only this newly created test session", false);
      }
    }
  }
  return result(checks.some((c) => c.status === "FAIL") ? "FAIL" : "PASS");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = await runAuthStorageSmoke(
    configFromEnvironment(process.env, process.argv.includes("--storage-probe"))
  );
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.status === "PASS" ? 0 : report.status === "BLOCKED" ? 2 : 1;
}
