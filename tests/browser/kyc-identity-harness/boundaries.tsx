import { createContext, useContext, useMemo, type ReactNode } from "react";

export const ownerA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const ownerB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export type Identity = { id: string; role: "fan" | "creator" };
export const AuthFixture = createContext<Identity>({ id: ownerA, role: "fan" });
export function useAuth() {
  const owner = useContext(AuthFixture);
  return useMemo(
    () => ({
      authenticated: true,
      user: { id: owner.id, email: "identity@example.invalid" },
      profile: {
        id:
          window.kycConfig.profileId === null ? undefined : window.kycConfig.profileId || owner.id,
        role: owner.role,
        display_name: "Fixture owner",
      },
    }),
    [owner]
  );
}
const router = {
  push: (href: string) => window.kycFixture.routes.push(href),
  replace: (href: string) => window.kycFixture.routes.push(href),
  prefetch: () => undefined,
};
export const useRouter = () => router;
export function PageShell({ children }: { children: ReactNode }) {
  return <main>{children}</main>;
}
export const useTheme = () => ({ theme: "dark" });
export const DiditSdk = {
  shared: {
    startVerification: () => {
      window.kycFixture.sdkCalls += 1;
      throw new Error("Unexpected verification SDK call");
    },
  },
};
export type Reply = { status?: number; body: Record<string, unknown>; hold?: string };
type Fixture = {
  identity: Identity;
  replies: Reply[];
  profileReplies: Reply[];
  requests: { path: string; method: string; owner: string; aborted: boolean }[];
  releases: Record<string, () => void>;
  routes: string[];
  callbacks: { owner: string; status: string }[];
  unexpected: string[];
  sdkCalls: number;
  switchOwner?: (role?: Identity["role"]) => void;
};
declare global {
  interface Window {
    kycConfig: {
      onboarding?: boolean;
      creator?: boolean;
      profileId?: string | null;
      profileReplies?: Reply[];
      replies: Reply[];
    };
    kycFixture: Fixture;
  }
}
export function statusReply(status: string): Reply {
  return {
    body: {
      success: true,
      status,
      canStart: status === "not_started",
      canRetry: false,
      canContinue: false,
      sessionId: null,
      verificationUrl: null,
      decidedAt: null,
    },
  };
}
export function installTransport() {
  const fixture: Fixture = {
    identity: { id: ownerA, role: window.kycConfig.creator ? "creator" : "fan" },
    replies: [...window.kycConfig.replies],
    profileReplies: [...(window.kycConfig.profileReplies || [])],
    requests: [],
    releases: {},
    routes: [],
    callbacks: [],
    unexpected: [],
    sdkCalls: 0,
  };
  window.kycFixture = fixture;
  window.fetch = async (input, init) => {
    const url = new URL(
      typeof input === "string" ? input : input instanceof Request ? input.url : String(input),
      location.href
    );
    const request = {
      path: url.pathname,
      method: init?.method || "GET",
      owner: fixture.identity.id,
      aborted: false,
    };
    fixture.requests.push(request);
    init?.signal?.addEventListener("abort", () => {
      request.aborted = true;
    });
    if (
      url.origin !== location.origin ||
      !["/api/profile", "/api/kyc/status"].includes(url.pathname) ||
      request.method !== "GET"
    ) {
      fixture.unexpected.push(`${request.method} ${url.href}`);
      throw new Error(`Unexpected fixture fetch: ${url.href}`);
    }
    if (url.pathname === "/api/profile") {
      const reply = fixture.profileReplies.shift();
      if (reply) return Response.json(reply.body, { status: reply.status || 200 });
      return Response.json({
        profile: {
          id: fixture.identity.id,
          role: fixture.identity.role,
          display_name: "Fixture owner",
          bio: "",
          avatar_url: "",
        },
      });
    }
    const reply = fixture.replies.shift() || statusReply("not_started");
    // Deliberately ignore AbortSignal: production must reject late owner continuations.
    if (reply.hold)
      await new Promise<void>((resolve) => {
        fixture.releases[reply.hold!] = resolve;
      });
    return Response.json(reply.body, { status: reply.status || 200 });
  };
}
