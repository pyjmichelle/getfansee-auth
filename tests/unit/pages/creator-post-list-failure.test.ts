import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// This repository uses the node test environment without a DOM renderer. Keep
// hook state between renders so requests, failure UI and retry run on the real page.
const harness = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  effects: [] as (() => void)[],
  fetch: vi.fn(),
  push: vi.fn(),
  auth: {
    authenticated: true,
    user: { id: "creator" },
    profile: { role: "creator", display_name: "Creator" },
  },
}));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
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
  useRef: (initial: unknown) => {
    const index = harness.cursor++;
    return (harness.slots[index] ??= { current: initial });
  },
  useEffect: (effect: () => void, deps?: unknown[]) => {
    const index = harness.cursor++;
    const previous = harness.slots[index] as unknown[] | undefined;
    if (!previous || !deps || deps.some((value, i) => !Object.is(value, previous[i]))) {
      harness.effects.push(effect);
      harness.slots[index] = deps;
    }
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/contexts/auth-context", () => ({ useAuth: () => harness.auth }));
vi.mock("@/hooks/use-count-up", () => ({ useCountUp: (count: number) => count }));
vi.mock("@/components/page-shell", () => ({
  PageShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/shells/studio-shell", () => ({
  StudioShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/ui/button", () => ({
  Button: ({ children, asChild: _asChild, ...props }: Record<string, unknown>) =>
    createElement("button", props, children as ReactNode),
}));
vi.mock("@/components/ui/alert-dialog", () => ({
  AlertDialog: () => null,
  AlertDialogAction: () => null,
  AlertDialogCancel: () => null,
  AlertDialogContent: () => null,
  AlertDialogDescription: () => null,
  AlertDialogFooter: () => null,
  AlertDialogHeader: () => null,
  AlertDialogTitle: () => null,
}));

import CreatorPostListPage from "@/app/creator/studio/post/list/page";
const router = { push: harness.push };
function render() {
  harness.cursor = 0;
  return CreatorPostListPage();
}
async function settle() {
  for (const effect of harness.effects.splice(0)) effect();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  return render();
}
function findRetry(
  node: ReactNode
): ReactElement<{ onClick: () => void; disabled: boolean; className: string }> | undefined {
  if (Array.isArray(node)) return node.map(findRetry).find(Boolean);
  if (!node || typeof node !== "object" || !("props" in node)) return;
  const element = node as ReactElement<{ children?: ReactNode }>;
  if (element.props.children === "Try again") return element as ReturnType<typeof findRetry>;
  return findRetry(element.props.children);
}

beforeEach(() => {
  harness.slots = [];
  harness.cursor = 0;
  harness.effects = [];
  vi.clearAllMocks();
  vi.stubGlobal("fetch", harness.fetch);
});
afterEach(() => vi.unstubAllGlobals());

describe("Creator library request failures", () => {
  it.each([500, 503])(
    "shows a retryable failure for HTTP %s, then recovers real posts",
    async (status) => {
      harness.fetch.mockResolvedValueOnce({ ok: false, status });
      render();
      let view = await settle();
      const html = renderToStaticMarkup(view);
      expect(html).toContain('role="alert"');
      expect(html).toContain('aria-label="Content library temporarily unavailable"');
      expect(html).toContain("Content library temporarily unavailable");
      expect(html).not.toContain("No content found");
      expect(html).not.toContain("Create your first post");
      const retry = findRetry(view)!;
      expect(retry.props.className).toContain("min-h-11");
      expect(retry.props.disabled).toBe(false);
      harness.fetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          nextCursor: null,
          posts: [
            { creator_id: "creator", id: "recovered", title: "Recovered post", visibility: "free" },
          ],
        }),
      });
      retry.props.onClick();
      view = render();
      expect(findRetry(view)).toBeUndefined();
      expect(renderToStaticMarkup(view)).toContain("Loading content library");
      view = await settle();
      const recovered = renderToStaticMarkup(view);
      expect(recovered).toContain("Recovered post");
      expect(recovered).not.toContain("Content library temporarily unavailable");
      expect(harness.fetch).toHaveBeenCalledTimes(2);
    }
  );

  it("shows the original empty state for a successful empty request", async () => {
    harness.fetch.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, posts: [], nextCursor: null }),
    });
    render();
    const html = renderToStaticMarkup(await settle());
    expect(html).toContain("No content found");
    expect(html).not.toContain("Content library temporarily unavailable");
    expect(findRetry(await settle())).toBeUndefined();
  });

  it.each([
    [
      "invalid JSON",
      {
        ok: true,
        json: async () => {
          throw new SyntaxError("invalid json");
        },
      },
    ],
    ["missing posts", { ok: true, json: async () => ({ success: true }) }],
    ["wrong posts type", { ok: true, json: async () => ({ success: true, posts: {} }) }],
    ["false success", { ok: true, json: async () => ({ success: false, posts: [] }) }],
    ["missing success", { ok: true, json: async () => ({ posts: [] }) }],
    ["null response", { ok: true, json: async () => null }],
  ])("keeps %s in the retryable failure state", async (_name, response) => {
    harness.fetch.mockResolvedValue(response);
    render();
    const failed = await settle();
    const html = renderToStaticMarkup(failed);
    expect(html).toContain("Content library temporarily unavailable");
    expect(html).not.toContain("No content found");
    expect(findRetry(failed)!.props.disabled).toBe(false);
  });

  it("makes retry available again after another failure without showing an empty success", async () => {
    harness.fetch.mockRejectedValue(new Error("network failed"));
    render();
    const failed = await settle();
    findRetry(failed)!.props.onClick();
    render();
    const failedAgain = await settle();
    expect(findRetry(failedAgain)!.props.disabled).toBe(false);
    expect(renderToStaticMarkup(failedAgain)).not.toContain("No content found");
    expect(harness.fetch).toHaveBeenCalledTimes(2);
  });
});
