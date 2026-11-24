import { type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { Post } from "@/lib/types";

// Preserve the component's state across prop changes without a browser/DOM.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0 }));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots))
      hooks.slots[index] = typeof initial === "function" ? initial() : initial;
    return [hooks.slots[index], vi.fn()];
  },
  useEffect: vi.fn(),
  useCallback: (callback: unknown) => callback,
}));
vi.mock("@/contexts/unlock-context", () => ({
  useUnlock: () => ({ addUnlockedPost: vi.fn(), isUnlocked: () => false }),
}));
vi.mock("@/components/page-shell", () => ({ PageShell: () => null }));
vi.mock("@/components/tip-modal", () => ({ TipModal: () => null }));
vi.mock("@/components/paywall-modal", () => ({ PaywallModal: () => null }));
vi.mock("@/components/share-modal", () => ({ ShareModal: () => null }));
vi.mock("@/lib/analytics", () => ({ Analytics: {} }));

import { HomeFeedClient } from "@/app/home/components/HomeFeedClient";
import { HomeFeedUnavailable } from "@/app/home/components/HomeFeedUnavailable";
function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as ReactElement<{ children?: ReactNode }>;
  return [element as ReactElement<Record<string, unknown>>, ...elements(element.props.children)];
}

describe("Home server-refresh data", () => {
  it("replaces both feed posts and entitlement state after retry on the same client instance", () => {
    hooks.slots = [];
    hooks.cursor = 0;
    const initial = HomeFeedClient({
      initialPosts: [],
      initialUnlockedStates: new Map(),
      feedUnavailable: true,
      currentUser: null,
    });
    expect(elements(initial).some((node) => node.type === HomeFeedUnavailable)).toBe(true);

    hooks.cursor = 0;
    const recovered = HomeFeedClient({
      initialPosts: [
        { id: "recovered", creator_id: "creator", visibility: "ppv", content: "Recovered content" },
      ] as Post[],
      initialUnlockedStates: new Map([["recovered", true]]),
      feedUnavailable: false,
      currentUser: null,
    });
    const recoveredNodes = elements(recovered);
    expect(recoveredNodes.some((node) => node.type === HomeFeedUnavailable)).toBe(false);
    const card = recoveredNodes.find(
      (node) => (node.props.post as Post | undefined)?.id === "recovered"
    );
    expect(card?.props.post).toMatchObject({ id: "recovered", content: "Recovered content" });
    expect(card?.props.isUnlocked).toBe(true);

    hooks.cursor = 0;
    const relocked = HomeFeedClient({
      initialPosts: [
        { id: "recovered", creator_id: "creator", visibility: "ppv", content: "", is_locked: true },
      ] as Post[],
      initialUnlockedStates: new Map([["recovered", false]]),
      feedUnavailable: false,
      currentUser: null,
    });
    const relockedCard = elements(relocked).find(
      (node) => (node.props.post as Post | undefined)?.id === "recovered"
    );
    expect(relockedCard?.props.isUnlocked).toBe(false);
    expect(relockedCard?.props.post).toMatchObject({ content: "", is_locked: true });
  });
});
