import { describe, expect, it } from "vitest";
import {
  canResolveReport,
  readReports,
  readResolution,
  ReportRequests,
} from "@/components/admin/report-protocol";

const report = {
  id: "12345678-1234-4234-8234-123456789012",
  reporter_id: "12345678-1234-4234-8234-123456789013",
  reported_id: "12345678-1234-4234-8234-123456789014",
  reported_type: "post",
  reason: "spam",
  description: null,
  status: "pending",
  created_at: "2026-12-03T10:00:00Z",
  reporter: { display_name: null, avatar_url: null },
};
const json = (body: unknown, status = 200) => Response.json(body, { status });

describe("admin report response boundary", () => {
  it("distinguishes a real empty list from HTTP failures and malformed responses", async () => {
    await expect(readReports(json({ reports: [] }))).resolves.toEqual([]);
    await expect(readReports(json({ reports: [] }, 503))).rejects.toThrow("unavailable");
    await expect(readReports(json({}))).rejects.toThrow("invalid");
    await expect(readReports(json({ reports: null }))).rejects.toThrow("invalid");
  });

  it("accepts nullable reporter fields but rejects unsafe list items before rendering", async () => {
    await expect(readReports(json({ reports: [report] }))).resolves.toEqual([report]);
    for (const invalid of [
      { ...report, created_at: "not-a-date" },
      { ...report, reported_type: "unknown" },
      { ...report, status: "resolved" },
      { ...report, reporter_id: null },
    ]) {
      await expect(readReports(json({ reports: [invalid] }))).rejects.toThrow("invalid");
    }
  });

  it("requires both HTTP 200 and literal success true to acknowledge a resolution", async () => {
    await expect(readResolution(json({ success: true }))).resolves.toBeUndefined();
    for (const status of [400, 401, 403, 404, 409, 503]) {
      await expect(readResolution(json({ success: true }, status))).rejects.toThrow();
    }
    await expect(readResolution(json({ success: true }, 202))).rejects.toThrow("not confirmed");
    await expect(readResolution(json({ success: false }))).rejects.toThrow("not confirmed");
    await expect(readResolution(json({ success: "true" }))).rejects.toThrow("not confirmed");
  });

  it("turns non-JSON responses into retryable protocol errors", async () => {
    await expect(readReports(new Response("<html>upstream error</html>"))).rejects.toThrow(
      "invalid"
    );
    await expect(readResolution(new Response("<html>upstream error</html>"))).rejects.toThrow(
      "not confirmed"
    );
  });

  it("explains expired permission and already handled failures", async () => {
    await expect(readResolution(json({}, 401))).rejects.toThrow("Sign in again");
    await expect(readResolution(json({}, 403))).rejects.toThrow("permission");
    await expect(readResolution(json({}, 409))).rejects.toThrow("already been handled");
  });

  it("only offers supported type and action combinations", () => {
    for (const type of ["post", "user", "comment"] as const) {
      expect(canResolveReport(type, "no_violation")).toBe(true);
      expect(canResolveReport(type, "delete")).toBe(type === "post");
      expect(canResolveReport(type, "ban")).toBe(type === "user");
    }
  });
});

describe("admin inbox request ownership", () => {
  it("invalidates earlier loads even if their transport completes late", () => {
    const requests = new ReportRequests();
    const oldLoad = requests.beginLoad();
    const nextLoad = requests.beginLoad();
    expect(oldLoad.signal.aborted).toBe(true);
    expect(nextLoad.signal.aborted).toBe(false);
  });

  it("synchronously prevents duplicate submissions and invalidates a pre-action read", () => {
    const requests = new ReportRequests();
    const oldLoad = requests.beginLoad();
    const mutation = requests.beginMutation()!;
    expect(oldLoad.signal.aborted).toBe(true);
    expect(requests.beginMutation()).toBeNull();
    requests.finishMutation(mutation);
    expect(requests.beginMutation()).not.toBeNull();
  });

  it("cancels both requests on unmount or identity change, including late callbacks", () => {
    const requests = new ReportRequests();
    const mutation = requests.beginMutation()!;
    const refresh = requests.beginLoad();
    requests.cancel();
    expect(mutation.signal.aborted).toBe(true);
    expect(refresh.signal.aborted).toBe(true);
    const replacement = requests.beginMutation();
    requests.finishMutation(mutation);
    expect(replacement).not.toBeNull();
    expect(requests.beginMutation()).toBeNull();
  });
});
