import { KYC_STATUS, type KycStatus } from "@/lib/kyc/kyc-status";

export interface IdentitySnapshot {
  status: KycStatus | null;
  loading: boolean;
  error: string | null;
}

/** Auth profile comes from the current server bootstrap; API authorization remains authoritative. */
export function canEnterCreatorStudio(
  auth: {
    authenticated: boolean;
    user: { id: string } | null;
    profile: { id?: string; role: string } | null;
  },
  ownerId: string | null
): boolean {
  return Boolean(
    ownerId &&
    auth.authenticated &&
    auth.user?.id === ownerId &&
    auth.profile?.id === ownerId &&
    auth.profile.role === "creator"
  );
}

/** One instance per authenticated owner. Disposal invalidates even non-cooperative late responses. */
export function createIdentityReader(ownerId: string | null) {
  let snapshot: IdentitySnapshot = { status: null, loading: Boolean(ownerId), error: null };
  let controller: AbortController | null = null;
  let generation = 0;
  const listeners = new Set<() => void>();
  const publish = (next: IdentitySnapshot) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    cancel() {
      generation += 1;
      controller?.abort();
      controller = null;
    },
    async refresh() {
      if (!ownerId || controller) return;
      const request = new AbortController();
      controller = request;
      const current = ++generation;
      publish({ ...snapshot, loading: true, error: null });
      try {
        const response = await fetch("/api/kyc/status", {
          cache: "no-store",
          signal: request.signal,
        });
        if (!response.ok) throw new Error("Status unavailable");
        const data = await response.json();
        if (data.success !== true || !Object.values(KYC_STATUS).includes(data.status)) {
          throw new Error("Invalid status response");
        }
        if (current !== generation) return;
        publish({ status: data.status, loading: false, error: null });
      } catch {
        if (current !== generation || request.signal.aborted) return;
        publish({
          ...snapshot,
          loading: false,
          error: "Unable to load identity verification status. Please retry.",
        });
      } finally {
        if (current === generation) controller = null;
      }
    },
  };
}
