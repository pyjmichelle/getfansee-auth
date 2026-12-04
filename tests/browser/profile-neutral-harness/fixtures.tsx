import { createContext, useContext, type ComponentProps } from "react";

export const initialIdentity = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const secondIdentity = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const AuthFixture = createContext(initialIdentity);
export function useAuth() {
  const id = useContext(AuthFixture);
  return {
    authenticated: true,
    user: { id, email: "fixture@example.invalid" },
    profile: { role: window.profileCreator ? "creator" : "fan", display_name: "Fixture Fan" },
  };
}
const router = {
  push: (href: string) => window.profileFixture.routes.push(href),
  replace: (href: string) => window.profileFixture.routes.push(href),
  prefetch: () => undefined,
};
export const useRouter = () => router;
export const usePathname = () => "/me";
export const useSkeletonMetric = () => undefined;
export const useWalletBalance = () => ({ balanceDollars: 0, isLoading: false });
export async function signOut() {
  window.profileFixture.signOuts += 1;
}
export async function uploadAvatar(file: File, owner: string) {
  window.profileFixture.uploads.push({ name: file.name, owner });
  return "/fixture-avatar.png";
}
export default function Link({
  prefetch: _prefetch,
  ...props
}: ComponentProps<"a"> & { prefetch?: boolean }) {
  return <a {...props} />;
}
type Reply = { status: number; body: unknown; hold?: boolean };
type Fixture = {
  replies: Record<string, Reply[]>;
  requests: { path: string; method: string; body?: unknown; owner?: string | null }[];
  release: Record<string, (() => void) | undefined>;
  routes: string[];
  uploads: { name: string; owner: string }[];
  signOuts: number;
  identity: string;
  switchIdentity?: () => void;
};
declare global {
  interface Window {
    profileFixture: Fixture;
    profileInitialFailure?: boolean;
    profileCreator?: boolean;
  }
}
export function installTransport() {
  const fixture: Fixture = {
    replies: window.profileInitialFailure ? { "/api/profile": [{ status: 503, body: {} }] } : {},
    requests: [],
    release: {},
    routes: [],
    uploads: [],
    signOuts: 0,
    identity: initialIdentity,
  };
  window.profileFixture = fixture;
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = String(input);
    if (!url.startsWith("/api/")) return originalFetch(input, init);
    const method = init?.method || "GET";
    fixture.requests.push({
      path: url,
      method,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      owner: new Headers(init?.headers).get("X-Expected-User-Id"),
    });
    const reply = fixture.replies[url]?.shift() || {
      status: 200,
      body:
        url === "/api/profile"
          ? {
              profile: {
                id: fixture.identity,
                role: window.profileCreator ? "creator" : "fan",
                display_name: fixture.identity === initialIdentity ? "Fixture Fan" : "Second Fan",
                bio: "Fixture biography",
                avatar_url: null,
              },
            }
          : url === "/api/save/creator"
            ? { creators: [] }
            : { success: true },
    };
    // Ignore abort deliberately: real page guards must reject old continuations.
    if (reply.hold)
      await new Promise<void>((resolve) => {
        fixture.release[url] = resolve;
      });
    return Response.json(reply.body, { status: reply.status });
  };
}
