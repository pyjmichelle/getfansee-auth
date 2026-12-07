import { AuthFrame } from "../AuthFrame";
export default function Loading() {
  return (
    <AuthFrame>
      <p role="status" aria-live="polite">
        Loading your account…
      </p>
    </AuthFrame>
  );
}
