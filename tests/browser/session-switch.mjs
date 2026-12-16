// Run from the repository root. Uses the real AuthProvider, editor and upload queue,
// with local substitutes for Supabase, navigation and unrelated page chrome.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { chromium, expect } from "@playwright/test";
const root = process.cwd();
const { build } = createRequire(import.meta.url)(root + "/node_modules/.pnpm/node_modules/esbuild");
const fixture = `
export const useRouter=()=>router;
const router={push:()=>{},replace:()=>{},refresh:()=>window.refreshes++};
export const PageShell=({children})=><main>{children}</main>;
export const TagSelector=()=>null;
export default function Link({children}){return <a>{children}</a>}
export function getSupabaseBrowserClient(){
 return {
   auth:{onAuthStateChange(cb){window.notifyAuth=cb;return {data:{subscription:{unsubscribe(){}}}}}},
   storage:{from:()=>({uploadToSignedUrl:()=>new Promise(resolve=>{window.finishUpload=()=>resolve({error:null})})})}
 };
}
`;
const bundle = await build({
  stdin: {
    loader: "tsx",
    resolveDir: root,
    contents: `
 import {createRoot} from "react-dom/client";
 import {AuthProvider} from "@/contexts/auth-context";
 import Editor from "@/app/creator/new-post/page";
 const root=createRoot(document.getElementById("root"));
 window.refreshes=0;
 window.renderUser=id=>root.render(<AuthProvider initialAuth={{authenticated:true,user:{id,email:id+"@example.invalid"},profile:{display_name:id,role:"creator",avatar_url:null}}}><Editor/></AuthProvider>);
 window.renderUser("A");
 `,
  },
  jsx: "automatic",
  bundle: true,
  write: false,
  outfile: "session.js",
  define: { "process.env.NODE_ENV": '"development"', "process.env": "{}" },
  plugins: [
    {
      name: "isolate",
      setup(b) {
        b.onResolve(
          {
            filter:
              /^(next\/(navigation|link)|@\/components\/(page-shell|tag-selector)|@\/lib\/supabase\/client)$/,
          },
          () => ({ path: "fixture", namespace: "session" })
        );
        b.onLoad({ filter: /.*/, namespace: "session" }, () => ({
          loader: "tsx",
          resolveDir: root,
          contents: fixture,
        }));
      },
    },
  ],
});
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ serviceWorkers: "block" });
  const errors = [],
    requests = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  await page.route("**/*", (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (request.resourceType() === "document" && path === "/")
      return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    requests.push([request.method(), path, request.headers()["x-expected-user-id"]]);
    if (request.method() === "POST" && path === "/api/media/uploads")
      return route.fulfill({
        json: { success: true, uploadId: id, path: "fixture", token: "fixture" },
      });
    if (request.method() === "DELETE" && path === "/api/media/uploads/" + id)
      return route.fulfill({ status: 404, json: { success: false } });
    errors.push(path);
    return route.abort();
  });
  await page.goto("http://127.0.0.1:35461/");
  await page.addScriptTag({ content: bundle.outputFiles.find((f) => f.path.endsWith(".js")).text });
  const body = page.getByTestId("post-content");
  await body.fill("Private draft A", { timeout: 5000 });
  await page.getByTestId("file-input").setInputFiles(
    ["one.png", "two.png"].map((name) => ({
      name,
      mimeType: "image/png",
      buffer: Buffer.from("file"),
    }))
  );
  await page.waitForFunction(() => !!window.finishUpload, undefined, { timeout: 5000 });
  await page.evaluate(() => window.notifyAuth("SIGNED_IN", { user: { id: "B" } }));
  await expect(page.getByRole("status")).toContainText("Account changed");
  await expect(body).toHaveCount(0);
  await page.evaluate(() => {
    window.renderUser("B");
    window.finishUpload();
  });
  await expect(body).toHaveValue("");
  await expect.poll(() => requests.length).toBe(2);
  assert.deepEqual(requests, [
    ["POST", "/api/media/uploads", "A"],
    ["DELETE", "/api/media/uploads/" + id, undefined],
  ]);
  assert.deepEqual(errors, []);
  assert.equal(await page.evaluate(() => window.refreshes), 1);
  for (const [event, next] of [
    ["INITIAL_SESSION", null],
    ["INITIAL_SESSION", "C"],
    ["TOKEN_REFRESHED", "D"],
    ["USER_UPDATED", "E"],
  ]) {
    await body.fill("Draft must not survive");
    await page.evaluate(
      ([event, id]) => window.notifyAuth(event, id ? { user: { id } } : null),
      [event, next]
    );
    await expect(body).toHaveCount(0);
    await expect(page.getByRole("status")).toContainText("Account changed");
    await page.evaluate((id) => window.renderUser(id), next || "guest-fixture");
    await expect(body).toHaveValue("");
  }
  assert.equal(await page.evaluate(() => window.refreshes), 5);
  assert.deepEqual(errors, []);
  console.log(
    "PASS",
    execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    "Delayed auth refresh and two-file queue with synthetic SDK and HTTP"
  );
} finally {
  await browser.close();
}
