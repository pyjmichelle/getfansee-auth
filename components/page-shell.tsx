"use client";

import { NavHeader } from "@/components/nav-header";
import { BottomNavigation } from "@/components/bottom-navigation";
import { SiteFooter } from "@/components/site-footer";
import "@/styles/neutral-v6.css";
import { cn } from "@/lib/utils";

type MaxWidth = "sm" | "md" | "lg" | "xl" | "2xl" | "3xl" | "4xl" | "5xl" | "6xl" | "full";

interface PageShellProps {
  children: React.ReactNode;
  /** Opt in per migrated page; legacy pages retain their existing theme. */
  theme?: "legacy" | "neutral";
  user?: {
    username: string;
    role: "fan" | "creator";
    avatar?: string;
  } | null;
  beforeNavigate?: () => boolean;
  notificationCount?: number;
  maxWidth?: MaxWidth;
  className?: string;
  mainClassName?: string;
  noPadding?: boolean;
  /** When the page has its own fixed bottom action bar, suppress the shared BottomNavigation on mobile */
  hideBottomNav?: boolean;
}

const maxWidthMap: Record<MaxWidth, string> = {
  sm: "max-w-sm",
  md: "max-w-md",
  lg: "max-w-lg",
  xl: "max-w-xl",
  "2xl": "max-w-2xl",
  "3xl": "max-w-3xl",
  "4xl": "max-w-4xl",
  "5xl": "max-w-5xl",
  "6xl": "max-w-6xl",
  full: "max-w-full",
};

export function PageShell({
  children,
  theme = "legacy",
  user,
  beforeNavigate,
  notificationCount = 0,
  maxWidth = "4xl",
  className,
  mainClassName,
  noPadding = false,
  hideBottomNav = false,
}: PageShellProps) {
  return (
    <div
      className={cn(
        "min-h-dvh bg-[var(--bg-base)] flex flex-col overflow-x-hidden",
        theme === "neutral" && "gfs-v6 gfs-neutral",
        className
      )}
    >
      <NavHeader
        beforeNavigate={beforeNavigate}
        theme={theme}
        user={user ?? undefined}
        notificationCount={notificationCount}
      />
      <main
        className={cn(
          "flex-1 pt-4 md:pt-6 overflow-x-hidden",
          hideBottomNav ? "pb-6 lg:pb-8" : "pb-28 lg:pb-8",
          !noPadding && [maxWidthMap[maxWidth], "mx-auto px-4 md:px-6"],
          mainClassName
        )}
      >
        {children}
      </main>
      {/* Desktop footer — hidden on mobile/tablet where BottomNavigation takes over */}
      <div className="hidden lg:block">
        <SiteFooter theme={theme} />
      </div>
      {!hideBottomNav && (
        <BottomNavigation
          theme={theme}
          notificationCount={notificationCount}
          userRole={user?.role}
        />
      )}
    </div>
  );
}
