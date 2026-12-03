import { createContext, useContext, type ComponentProps } from "react";

export const initialIdentity = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const AuthFixture = createContext(initialIdentity);
export function useAuth() {
  const id = useContext(AuthFixture);
  return { authenticated: true, user: { id }, profile: { role: "admin" } };
}
const router = { replace: () => undefined };
export const useRouter = () => router;
export const useSkeletonMetric = () => undefined;
export const Analytics = { adminReportResolved: () => undefined };
export default function Link(props: ComponentProps<"a">) {
  return <a {...props} />;
}

export const fixtureReport = {
  id: "12345678-1234-4234-8234-123456789012",
  reporter_id: "12345678-1234-4234-8234-123456789013",
  reported_id: "12345678-1234-4234-8234-123456789014",
  reported_type: "post",
  reason: "Synthetic fixture report",
  description: "Browser fixture only",
  status: "pending",
  created_at: "2026-12-03T08:00:00Z",
};
type Reply = { status: number; body: unknown; hold?: boolean };
type Fixture = {
  get: Reply[];
  patch: Reply[];
  requests: { method: string; body?: unknown }[];
  release: Record<string, (() => void) | undefined>;
  switchIdentity?: () => void;
};
declare global {
  interface Window {
    reportFixture: Fixture;
    reportInitialGetFailure?: boolean;
  }
}

export function installTransport() {
  const fixture: Fixture = {
    get: window.reportInitialGetFailure ? [{ status: 503, body: {} }] : [],
    patch: [],
    requests: [],
    release: {},
  };
  window.reportFixture = fixture;
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    if (String(input) !== "/api/admin/reports") return originalFetch(input, init);
    const method = init?.method || "GET";
    fixture.requests.push({ method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const reply = (method === "PATCH" ? fixture.patch : fixture.get).shift() || {
      status: 200,
      body: method === "PATCH" ? { success: true } : { reports: [fixtureReport] },
    };
    // Intentionally ignore AbortSignal: late results must still be rejected by the page.
    if (reply.hold)
      await new Promise<void>((resolve) => {
        fixture.release[method] = resolve;
      });
    return Response.json(reply.body, { status: reply.status });
  };
}
