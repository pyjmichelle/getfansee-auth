import type { ReactNode } from "react";
import Link from "next/link";

/** Auth-only presentation. Authentication and access checks stay in their existing owners. */
export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <div className="auth-v6" data-testid="page-ready">
      <header className="auth-v6-header">
        <Link href="/" className="auth-v6-brand" aria-label="GetFanSee home">
          GetFanSee<span aria-hidden="true">.</span>
        </Link>
        <span className="auth-v6-adult">18+ ONLY</span>
      </header>
      <main className="auth-v6-main">
        <aside className="auth-v6-intro" aria-label="Welcome to GetFanSee">
          <p className="auth-v6-eyebrow">CREATORS. CONTENT. CONNECTION.</p>
          <p className="auth-v6-statement">
            Your world.
            <br />A little closer.
          </p>
          <p className="auth-v6-description">
            A space to discover independent creators and the content they share.
          </p>
          <div className="auth-v6-rule" />
          <p className="auth-v6-note">
            For adults aged 18 and over.
            <br />
            Access depends on your region and verification.
          </p>
        </aside>
        <section className="auth-v6-panel" aria-label="Your account">
          <div className="auth-v6-card">{children}</div>
        </section>
      </main>
      <footer className="auth-v6-footer">
        <span>© 2026 GetFanSee</span>
        <nav aria-label="Legal">
          <Link href="/terms">Terms</Link>
          <Link href="/privacy">Privacy</Link>
          <Link href="/support">Help</Link>
        </nav>
      </footer>
    </div>
  );
}
