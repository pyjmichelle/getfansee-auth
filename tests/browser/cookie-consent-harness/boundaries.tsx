import type { AnchorHTMLAttributes } from "react";

export const usePathname = () => "/auth";
export default function Link(props: AnchorHTMLAttributes<HTMLAnchorElement>) {
  return <a {...props} />;
}

function unexpectedAuthCall(): never {
  throw new Error("Auth service is outside this cookie consent UI harness");
}

const client = { auth: new Proxy({}, { get: () => unexpectedAuthCall }) };
export const getSupabaseBrowserClient = () => client;
export const ensureProfile = unexpectedAuthCall;
export const signInWithGoogle = unexpectedAuthCall;
export const signUpWithEmail = unexpectedAuthCall;
