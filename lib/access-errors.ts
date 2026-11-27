/** Pure shared error: never includes provider text or server dependencies. */
export class EntitlementLookupError extends Error {
  constructor() {
    super("Content access temporarily unavailable");
    this.name = "EntitlementLookupError";
  }
}
