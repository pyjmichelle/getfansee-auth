import type { ComponentProps } from "react";

export const creatorId = "11111111-1111-4111-8111-111111111111";
export const viewerId = "22222222-2222-4222-8222-222222222222";
// Match AuthContext: identity references remain stable between unchanged renders.
const fixtureUser = { id: viewerId, email: "fixture@example.invalid" };
const fixtureProfile = { role: "fan", display_name: "Fixture Fan", avatar_url: null };
const fixtureAuth = {
  authenticated: true,
  user: fixtureUser,
  profile: fixtureProfile,
};
export const useAuth = () => fixtureAuth;
export const useParams = () => ({ id: creatorId });
export const usePathname = () => `/creator/${creatorId}`;
export const useRouter = () => ({
  push: (href: string) => window.creatorFixture.routes.push(href),
  back: () => window.creatorFixture.routes.push("back"),
  prefetch: () => undefined,
});
export const useSkeletonMetric = () => undefined;
export const useWalletBalance = () => ({ balanceDollars: 0, isLoading: false });
export default function Link({
  prefetch: _prefetch,
  ...props
}: ComponentProps<"a"> & { prefetch?: boolean }) {
  return <a {...props} />;
}

type Fixture = {
  requests: { path: string; method: string; body: unknown }[];
  unknownRequests: { path: string; method: string; reason: string }[];
  routes: string[];
  creatorStatus: number;
  postsStatus: number;
  unknown: boolean;
  followStatus: number;
  following: boolean;
  copied: string[];
};
declare global {
  interface Window {
    creatorFixture: Fixture;
    creatorConfig?: Partial<Fixture>;
  }
}
export function installTransport() {
  const fixture: Fixture = {
    requests: [],
    unknownRequests: [],
    routes: [],
    creatorStatus: 200,
    postsStatus: 200,
    unknown: false,
    followStatus: 200,
    following: false,
    copied: [],
    ...window.creatorConfig,
  };
  window.creatorFixture = fixture;
  Object.defineProperty(navigator, "share", { configurable: true, value: undefined });
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (url: string) => {
        fixture.copied.push(url);
      },
    },
  });
  window.fetch = async (input, init) => {
    const path = input instanceof Request ? input.url : String(input);
    const method = (
      init?.method || (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    const rawBody =
      init?.body ??
      (input instanceof Request && method !== "GET" ? await input.clone().text() : undefined);
    let requestBody: unknown = rawBody ?? null;
    const reject = (reason: string): never => {
      fixture.unknownRequests.push({ path, method, reason });
      throw new Error(`Unexpected fixture request: ${method} ${path}: ${reason}`);
    };
    if (typeof rawBody === "string") {
      try {
        requestBody = JSON.parse(rawBody);
      } catch {
        requestBody = rawBody;
      }
    }
    fixture.requests.push({ path, method, body: requestBody });
    const noBody = rawBody == null || rawBody === "";
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined)
    );
    const validFollowBody =
      typeof requestBody === "object" &&
      requestBody !== null &&
      !Array.isArray(requestBody) &&
      Object.keys(requestBody).length === 1 &&
      (requestBody as { creatorId?: unknown }).creatorId === creatorId &&
      headers.get("Content-Type") === "application/json";
    const followQuery = `/api/follow?creatorId=${creatorId}`;
    const readPaths = [
      `/api/creator/${creatorId}`,
      `/api/creator/${creatorId}/posts`,
      followQuery,
      `/api/subscription/status?creatorId=${creatorId}`,
      `/api/save/creator?creatorId=${creatorId}`,
    ];
    if (
      !(method === "GET" && readPaths.includes(path) && noBody) &&
      !(method === "POST" && path === `/api/creators/${creatorId}/view` && noBody) &&
      !(method === "POST" && path === "/api/follow" && validFollowBody) &&
      !(method === "DELETE" && path === followQuery && noBody)
    ) {
      return reject("Endpoint, method or request body is outside this scenario's allowlist");
    }
    let status = 200;
    let body: unknown;
    if (path === `/api/creator/${creatorId}`) {
      status = fixture.creatorStatus;
      body = {
        creator: {
          id: creatorId,
          display_name: "Fixture Creator",
          username: "fixture_creator",
          bio: "A public biography.\nA second line.",
          avatar_url: null,
          tags: ["editorial"],
          ...(!fixture.unknown ? { subscriber_count: 0, subscription_price_cents: 0 } : {}),
        },
      };
    } else if (path === `/api/creator/${creatorId}/posts`) {
      status = fixture.postsStatus;
      const post = {
        creator_id: creatorId,
        content: "",
        created_at: "2026-12-01T00:00:00Z",
        likes_count: 0,
        comments_count: 0,
      };
      const media = (id: string, type: "image" | "video" = "image") => [
        { id, media_url: `/api/media/${id}`, media_type: type },
      ];
      body = {
        posts: [
          { ...post, id: "free-text", title: "Free text", visibility: "free", media: [] },
          {
            ...post,
            id: "locked-price",
            title: "Locked portrait",
            visibility: "ppv",
            price_cents: null,
            media: media("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
          },
          {
            ...post,
            id: "locked-zero",
            title: "Zero price",
            visibility: "ppv",
            price_cents: 0,
            media: media("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "video"),
          },
          {
            ...post,
            id: "granted",
            title: "Purchased video",
            visibility: "ppv",
            price_cents: 500,
            media: media("cccccccc-cccc-4ccc-8ccc-cccccccccccc", "video"),
          },
          {
            ...post,
            id: "subscriber",
            title: "Subscriber post",
            visibility: "subscribers",
            media: media("dddddddd-dddd-4ddd-8ddd-dddddddddddd"),
          },
        ],
        unlockedStates: { granted: true },
      };
    } else if (path === followQuery || path === "/api/follow") {
      if (method !== "GET") {
        status = fixture.followStatus;
        if (status === 200) fixture.following = method === "POST";
      }
      body = {
        success: status === 200,
        following: fixture.following,
        ...(!fixture.unknown ? { count: fixture.following ? 1 : 0 } : {}),
        error: status === 200 ? undefined : "Follow failed. Try again.",
      };
    } else if (path === `/api/subscription/status?creatorId=${creatorId}`)
      body = { isSubscribed: false };
    else if (path === `/api/save/creator?creatorId=${creatorId}`)
      body = { success: true, saved: false };
    else if (path === `/api/creators/${creatorId}/view`) body = { success: true };
    else return reject("Allowlisted endpoint has no explicit response");
    return Response.json(body, { status });
  };
}
export async function signOut() {
  window.creatorFixture.routes.push("sign-out");
}
export async function getCurrentUser() {
  return fixtureUser;
}
export async function getWalletBalance() {
  return 0;
}
