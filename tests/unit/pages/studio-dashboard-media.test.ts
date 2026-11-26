import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const harness = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  effect: null as (() => () => void) | null,
  fetch: vi.fn(),
  push: vi.fn(),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const index = harness.cursor++;
    if (!(index in harness.slots)) harness.slots[index] = initial;
    return [
      harness.slots[index],
      (value: unknown) => {
        harness.slots[index] = typeof value === "function" ? value(harness.slots[index]) : value;
      },
    ];
  },
  useEffect: (effect: () => () => void) => {
    harness.effect = effect;
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: harness.push }) }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/contexts/auth-context", () => ({
  useAuth: () => ({
    authenticated: true,
    user: { id: "creator-id", email: "creator@example.test" },
    profile: { role: "creator", display_name: "Creator" },
  }),
}));
vi.mock("@/hooks/use-skeleton-metric", () => ({ useSkeletonMetric: () => undefined }));
vi.mock("@/components/page-shell", () => ({
  PageShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/shells/studio-shell", () => ({
  StudioShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/error-state", () => ({
  ErrorState: ({ title, message, retry }: { title: string; message: string; retry: () => void }) =>
    createElement(
      "div",
      { role: "alert" },
      title,
      message,
      createElement("button", { onClick: retry }, "Retry")
    ),
}));
vi.mock("@/components/media-display", () => ({
  MediaAsset: ({ src }: { src: string }) => createElement("img", { src }),
}));

import CreatorStudioPage from "@/app/creator/studio/page";
type Props = { children?: ReactNode; [key: string]: unknown };
function find(
  node: ReactNode,
  predicate: (node: ReactElement<Props>) => boolean
): ReactElement<Props> | undefined {
  if (Array.isArray(node)) return node.map((item) => find(item, predicate)).find(Boolean);
  if (!node || typeof node !== "object" || !("props" in node)) return;
  const element = node as ReactElement<Props>;
  return predicate(element) ? element : find(element.props.children, predicate);
}
const render = () => {
  harness.cursor = 0;
  return CreatorStudioPage();
};
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const metric = { value: 0, change: null, trend: null };
const payload = () => ({
  success: true,
  stats: {
    revenue: { ...metric, value: 1.25 },
    subscribers: metric,
    ppvSales: metric,
    visitors: { ...metric, metric: "profile_views" },
  },
  chartData: [],
  recentPosts: [
    {
      id: "post",
      type: "ppv",
      content: "Real recent post",
      mediaUrl: "",
      mediaType: null,
      createdAt: "2026-11-25T00:00:00Z",
      likes: 0,
      views: null,
      revenue: 1.25,
    },
  ],
});
async function load(response: unknown) {
  harness.fetch.mockResolvedValueOnce(response);
  render();
  harness.effect?.();
  await tick();
  return render();
}
beforeEach(() => {
  harness.slots = [];
  harness.cursor = 0;
  harness.effect = null;
  vi.clearAllMocks();
  vi.stubGlobal("fetch", harness.fetch);
});
afterEach(() => vi.unstubAllGlobals());

describe("truthful studio dashboard", () => {
  it("loads one selected-range response, renders unknown views/growth as dashes and labels net USD accurately", async () => {
    const view = await load({ ok: true, json: async () => payload() });
    expect(harness.fetch).toHaveBeenCalledTimes(1);
    expect(harness.fetch.mock.calls[0][0]).toContain(
      "timeRange=30d&includeChart=true&includePosts=true"
    );
    const html = renderToStaticMarkup(view);
    expect(html).toContain("Views: —");
    expect(html).toContain("Net earned (USD)");
    expect(html).toContain("$1.25");
    expect(html).toContain("Profile views");
    expect(html).toContain("not unique people");
    expect(html).toContain("Active subscriptions started");
    expect(html).not.toContain("Top Performing");
    expect(html).not.toContain("Revenue Breakdown");
    expect(html).not.toContain("+100%");
    expect(html).not.toContain("<img");
  });

  it("shows real zero only for a successful empty result", async () => {
    const empty = payload();
    empty.recentPosts = [];
    empty.stats.revenue.value = 0;
    const html = renderToStaticMarkup(await load({ ok: true, json: async () => empty }));
    expect(html).toContain("No posts yet");
    expect(html).toContain("$0.00");
    expect(html).not.toContain("Studio data unavailable");
  });

  it.each(["http", "invalid-json", "missing-fields", "wrong-metric"])(
    "keeps %s failures out of successful zero/empty states",
    async (failure) => {
      const body = payload();
      if (failure === "wrong-metric") body.stats.visitors.metric = "unique_visitors";
      const response = {
        ok: failure !== "http",
        json: async () => {
          if (failure === "invalid-json") throw new SyntaxError("private detail");
          return failure === "missing-fields" ? { success: true } : body;
        },
      };
      const view = await load(response);
      const html = renderToStaticMarkup(view);
      expect(html).toContain("Studio data unavailable");
      expect(html).not.toContain("No posts yet");
      expect(html).not.toContain("$0.00");
      expect(html).not.toContain("private detail");
      expect(find(view, (node) => node.props["data-testid"] === "creator-stats")).toBeUndefined();
    }
  );

  it("cancels stale range responses and sends the selected range on retry", async () => {
    let resolveOld!: (value: unknown) => void;
    harness.fetch.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveOld = resolve;
      })
    );
    let view = render();
    const cancel = harness.effect!();
    view = render();
    (
      find(view, (node) => node.type === "button" && node.props.children === "7d")!.props
        .onClick as () => void
    )();
    cancel();
    harness.fetch.mockResolvedValueOnce({ ok: true, json: async () => payload() });
    render();
    harness.effect?.();
    await tick();
    resolveOld({ ok: true, json: async () => ({ ...payload(), recentPosts: [] }) });
    await tick();
    expect(harness.fetch.mock.calls[1][0]).toContain("timeRange=7d");
    expect(harness.fetch.mock.calls[0][1].signal.aborted).toBe(true);
    expect(renderToStaticMarkup(render())).toContain("Real recent post");
  });
});
