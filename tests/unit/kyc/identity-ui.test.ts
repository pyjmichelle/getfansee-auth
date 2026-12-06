import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Node-only hook harness: run the real card's effects, requests, state reader and retry handler.
const h = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  key: null as string | null,
  effects: [] as (() => void)[],
  cleanups: [] as (() => void)[],
  auth: {
    authenticated: true,
    user: { id: "owner-a" },
    profile: { id: "owner-a" as string | undefined, role: "fan" },
  },
  fetch: vi.fn(),
  toast: vi.fn(),
  changed: vi.fn(),
}));
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  const memo = (factory: () => unknown, deps: unknown[]) => {
    const i = h.cursor++;
    const previous = h.slots[i] as { deps: unknown[]; value: unknown } | undefined;
    if (!previous || deps.some((dep, index) => !Object.is(dep, previous.deps[index]))) {
      h.slots[i] = { deps, value: factory() };
    }
    return (h.slots[i] as { value: unknown }).value;
  };
  return {
    ...react,
    useMemo: memo,
    useCallback: (callback: unknown, deps: unknown[]) => memo(() => callback, deps),
    useRef: (value: unknown) => memo(() => ({ current: value }), []),
    useSyncExternalStore: (_subscribe: unknown, get: () => unknown) => get(),
    useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
      memo(() => {
        h.effects.push(() => {
          const cleanup = effect();
          if (cleanup) h.cleanups.push(cleanup);
        });
      }, deps);
    },
    useState: (initial: unknown) => [initial, vi.fn()],
  };
});
vi.mock("@/contexts/auth-context", () => ({ useAuth: () => h.auth }));
vi.mock("sonner", () => ({ toast: { success: h.toast, error: h.toast } }));
vi.mock("@/components/ui/button", () => ({
  Button: ({
    children,
    asChild,
    onClick,
    disabled,
  }: {
    children: ReactNode;
    asChild?: boolean;
    onClick?: () => void;
    disabled?: boolean;
  }) => (asChild ? children : createElement("button", { onClick, disabled }, children)),
}));
import { KycStatusCard } from "@/components/kyc/kyc-status-card";
import { canEnterCreatorStudio, createIdentityReader } from "@/components/kyc/identity-access";

function render() {
  const outer = KycStatusCard({ approvedHref: "/creator/studio", onStatusChange: h.changed });
  if (outer.key !== h.key) {
    h.cleanups.splice(0).forEach((cleanup) => cleanup());
    h.slots = [];
    h.effects = [];
    h.key = outer.key;
  }
  h.cursor = 0;
  return (outer.type as (props: unknown) => ReactElement)(outer.props);
}
async function settle() {
  h.effects.splice(0).forEach((effect) => effect());
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  const view = render();
  h.effects.splice(0).forEach((effect) => effect());
  return view;
}
function retry(node: ReactNode): (() => Promise<void>) | undefined {
  if (Array.isArray(node)) return node.map(retry).find(Boolean);
  if (!node || typeof node !== "object" || !("props" in node)) return;
  const element = node as ReactElement<{ children?: ReactNode; onClick?: () => Promise<void> }>;
  if (element.props.children === "Retry status") return element.props.onClick;
  return retry(element.props.children);
}
const ok = (status: string) => ({ ok: true, json: async () => ({ success: true, status }) });
beforeEach(() => {
  h.slots = [];
  h.cursor = 0;
  h.key = null;
  h.effects = [];
  h.cleanups = [];
  h.auth = {
    authenticated: true,
    user: { id: "owner-a" },
    profile: { id: "owner-a" as string | undefined, role: "fan" },
  };
  vi.clearAllMocks();
  vi.stubGlobal("fetch", h.fetch);
  vi.useFakeTimers();
});
afterEach(() => {
  h.cleanups.forEach((cleanup) => cleanup());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("identity approval UI and owner isolation", () => {
  it("shows approved identity for a Fan without activation, Studio entry or automatic actions", async () => {
    h.fetch.mockResolvedValue(ok("approved"));
    render();
    const html = renderToStaticMarkup(await settle());
    expect(html).toContain("Identity approval does not grant Creator access");
    expect(html).toContain("Manual review is not currently available");
    expect(html).not.toContain('href="/creator/studio"');
    expect(html).not.toContain("now active");
    await vi.advanceTimersByTimeAsync(15000);
    expect(h.toast).not.toHaveBeenCalled();
    expect(h.changed).not.toHaveBeenCalled();
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });
  it("allows a current authenticated Creator owner to choose the Studio entry", async () => {
    h.auth.profile.role = "creator";
    h.fetch.mockResolvedValue(ok("approved"));
    render();
    expect(renderToStaticMarkup(await settle())).toContain('href="/creator/studio"');
    expect(canEnterCreatorStudio(h.auth, "another-owner")).toBe(false);
    expect(canEnterCreatorStudio({ ...h.auth, authenticated: false }, "owner-a")).toBe(false);
  });
  it.each([
    ["a stale Creator profile from another owner", "owner-a"],
    ["a Creator profile without an owner id", undefined],
  ])("hides Studio for %s in the new user's session", async (_label, profileId) => {
    h.auth.user.id = "owner-b";
    h.auth.profile = { id: profileId, role: "creator" };
    h.fetch.mockResolvedValue(ok("approved"));
    render();
    const html = renderToStaticMarkup(await settle());
    expect(html).not.toContain('href="/creator/studio"');
    expect(html).toContain("Creator access requires separate review");
    expect(canEnterCreatorStudio(h.auth, "owner-b")).toBe(false);
    expect(h.toast).not.toHaveBeenCalled();
  });
  it("hides prior approved identity immediately when the owner changes", async () => {
    h.fetch.mockResolvedValueOnce(ok("approved"));
    render();
    await settle();
    h.auth.user.id = "owner-b";
    h.fetch.mockResolvedValueOnce({ ok: false, status: 503 });
    expect(renderToStaticMarkup(render())).not.toContain("Identity Verified");
    const html = renderToStaticMarkup(await settle());
    expect(html).toContain("Unable to load");
    expect(html).not.toContain("Identity Verified");
    expect(html).not.toContain("Start Verification");
    expect(h.changed).not.toHaveBeenCalled();
  });
  it("renders a real 503 error with a working retry and no false not_started", async () => {
    h.fetch
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce(ok("not_started"));
    render();
    const failed = await settle();
    const html = renderToStaticMarkup(failed);
    expect(html).toContain('role="alert"');
    expect(html).toContain("Retry status");
    expect(html).not.toContain("Start Verification");
    expect(h.changed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(20000);
    expect(h.fetch).toHaveBeenCalledTimes(1);
    expect(retry(failed)).toBeTypeOf("function");
    retry(failed)?.();
    expect(renderToStaticMarkup(await settle())).toContain("Start Verification");
    expect(h.changed).not.toHaveBeenCalled();
  });
  it("preserves known pending state on read failure and resumes after explicit retry", async () => {
    const reader = createIdentityReader("owner-a");
    h.fetch
      .mockResolvedValueOnce(ok("submitted"))
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce(ok("approved"));
    await reader.refresh();
    await reader.refresh();
    expect(reader.getSnapshot()).toMatchObject({ status: "submitted", error: expect.any(String) });
    await reader.refresh();
    expect(reader.getSnapshot()).toEqual({ status: "approved", loading: false, error: null });
  });
  it("ignores canceled late responses, including when fetch ignores AbortSignal", async () => {
    let complete!: (response: ReturnType<typeof ok>) => void;
    h.fetch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        })
    );
    const reader = createIdentityReader("owner-a");
    const pending = reader.refresh();
    reader.cancel();
    complete(ok("approved"));
    await pending;
    expect(reader.getSnapshot().status).toBeNull();
    expect(createIdentityReader("owner-b").getSnapshot().status).toBeNull();
  });
});
