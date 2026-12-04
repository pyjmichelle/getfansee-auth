import { useSyncExternalStore, type AnchorHTMLAttributes } from "react";

// Only framework navigation, identity and non-UI service boundaries are fixtures.
// All Home, shell, button, menu, dialog and responsive sheet components are real.
declare global {
  interface Window {
    __homeNavigation: string[];
    __homeRefreshes: number;
    __homeIdentity: string;
    __homeSwitchUser: (id: string) => void;
  }
}
window.__homeNavigation = [];
window.__homeRefreshes = 0;
window.__homeIdentity = "fixture-fan";
export function usePathname() {
  return "/home";
}
export function useRouter() {
  return {
    push: (href: string) => window.__homeNavigation.push(href),
    refresh: () => window.__homeRefreshes++,
    prefetch: () => {},
  };
}
export default function Link({ href, onClick, ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a
      {...props}
      href={href}
      onClick={(event) => {
        event.preventDefault();
        onClick?.(event);
        if (href) window.__homeNavigation.push(href);
      }}
    />
  );
}
export function useAuth() {
  const id = useSyncExternalStore(
    (notify) => {
      window.addEventListener("fixture-identity", notify);
      return () => window.removeEventListener("fixture-identity", notify);
    },
    () => window.__homeIdentity
  );
  return {
    authenticated: true,
    user: { id, email: "fixture@example.invalid" },
    profile: { display_name: "Fixture Fan", role: "fan" },
  };
}
export function useWalletBalance() {
  return { balanceCents: 1234, balanceDollars: 12.34, isLoading: false };
}
export async function getCurrentUser() {
  return { id: "fixture-fan" };
}
export async function signOut() {}
export async function getWalletBalance() {
  return 12.34;
}
export const Analytics = new Proxy({}, { get: () => () => {} });
export function startRouteTransition() {}
