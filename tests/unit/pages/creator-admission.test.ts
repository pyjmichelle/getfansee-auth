import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import CreatorUpgradePage from "@/app/creator/upgrade/page";
import CreatorApplicationPage from "@/app/creator/upgrade/apply/page";

const auth = vi.hoisted(() => vi.fn());
vi.mock("@/contexts/auth-context", () => ({ useAuth: auth }));
vi.mock("@/components/page-shell", () => ({
  PageShell: ({ children }: { children: ReactNode }) => children,
}));

describe("Creator admission", () => {
  it("sends old application links to the access notice", () => {
    expect(CreatorApplicationPage).toThrow(
      expect.objectContaining({ digest: expect.stringContaining(";/creator/upgrade;") })
    );
  });

  it("keeps approval closed for fans and retains Studio navigation for creators", () => {
    for (const role of ["fan", "creator"]) {
      auth.mockReturnValue({ authenticated: true, user: {}, profile: { role } });
      const html = renderToStaticMarkup(createElement(CreatorUpgradePage));
      expect(html).toContain("New Creator approvals are currently unavailable");
      expect(html).toContain("Identity verification alone does not grant Creator access");
      expect(html).toContain('href="/me"');
      expect(html.includes('href="/creator/studio"')).toBe(role === "creator");
      expect(html).not.toMatch(/<form|upgrade\/(apply|kyc)|earning|payout|review time/i);
    }
  });
});
