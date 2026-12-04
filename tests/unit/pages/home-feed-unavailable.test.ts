import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  pending: false,
  startTransition: vi.fn((callback: () => void) => callback()),
}));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useTransition: () => [mocks.pending, mocks.startTransition],
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@/components/page-shell", () => ({
  PageShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/contexts/unlock-context", () => ({
  useUnlock: () => ({ addUnlockedPost: vi.fn(), isUnlocked: () => false }),
}));
vi.mock("@/components/tip-modal", () => ({ TipModal: () => null }));
vi.mock("@/components/paywall-modal", () => ({ PaywallModal: () => null }));
vi.mock("@/components/share-modal", () => ({ ShareModal: () => null }));
vi.mock("@/lib/analytics", () => ({ Analytics: {} }));

import { HomeFeedForOwner as HomeFeedClient } from "@/app/home/components/HomeFeedClient";
import { HomeFeedUnavailable } from "@/app/home/components/HomeFeedUnavailable";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.pending = false;
});

describe("visible Home feed failure", () => {
  const render = (feedUnavailable: boolean) =>
    renderToStaticMarkup(
      createElement(HomeFeedClient, {
        initialPosts: [],
        initialUnlockedStates: new Map(),
        currentUser: null,
        feedUnavailable,
      })
    );

  it("shows an alert and retry while retaining the Home layout, without a normal empty state", () => {
    const html = render(true);
    expect(html).toContain('data-testid="home-feed"');
    expect(html).toContain('role="alert"');
    expect(html).toContain("Feed temporarily unavailable");
    expect(html).toContain("Try again");
    expect(html).not.toContain("No posts yet");
    expect(html).not.toContain("You&#x27;re all caught up");
  });

  it("refreshes the server feed when retry is clicked", () => {
    const view = HomeFeedUnavailable();
    const retry = view.props.children[2];
    retry.props.onClick();
    expect(mocks.refresh).toHaveBeenCalledExactlyOnceWith();
    expect(mocks.startTransition).toHaveBeenCalledOnce();
  });

  it("announces pending retry, blocks repeated clicks, and allows retry after failure", () => {
    mocks.pending = true;
    const pendingView = HomeFeedUnavailable();
    const retry = pendingView.props.children[2];
    expect(retry.props.disabled).toBe(true);
    expect(retry.props.className).toContain("min-h-11");
    expect(pendingView.props["aria-busy"]).toBe(true);
    retry.props.onClick();
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(render(true)).toContain("Retrying…");
    mocks.pending = false;
    const retryAfterFailure = HomeFeedUnavailable().props.children[2];
    expect(retryAfterFailure.props.disabled).toBe(false);
    retryAfterFailure.props.onClick();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it("keeps the genuine successful empty feed as an empty state", () => {
    const html = render(false);
    expect(html).toContain("No posts yet");
    expect(html).not.toContain("Feed temporarily unavailable");
    expect(html).not.toContain('role="alert"');
  });
});
