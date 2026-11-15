import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProfileReadGuard, fetchEditableProfile } from "@/app/me/profile-load";

const savedProfile = {
  id: "self",
  display_name: "Saved name",
  bio: "An existing biography",
  avatar_url: null,
  role: "fan",
};

function deferredResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("profile form hydration and stale reads", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("keeps editing disabled until every persisted field has loaded", async () => {
    const response = deferredResponse();
    fetchMock.mockReturnValue(response.promise);
    const guard = createProfileReadGuard();
    expect(guard.canEdit()).toBe(false);
    const read = guard.beginRead();
    const loading = fetchEditableProfile("self", guard, read);
    expect(guard.canEdit()).toBe(false);
    response.resolve(Response.json({ profile: savedProfile }));
    expect(await loading).toEqual(savedProfile);
    expect(guard.canEdit()).toBe(true);
  });

  it.each([401, 404, 500])(
    "does not allow saving after GET HTTP %s even with an SSR snapshot",
    async (status) => {
      // Auth's SSR snapshot omits bio and is intentionally never passed to completeRead.
      const guard = createProfileReadGuard();
      fetchMock.mockResolvedValue(Response.json({ error: "load failed" }, { status }));
      await expect(fetchEditableProfile("self", guard, guard.beginRead())).rejects.toThrow(
        "Profile request failed"
      );
      expect(guard.canEdit()).toBe(false);
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(fetchMock.mock.calls[0][0]).toBe("/api/profile");
    }
  );

  it.each([
    { id: "self", display_name: "SSR name", avatar_url: null, role: "fan" },
    { ...savedProfile, id: "another-user" },
    { ...savedProfile, bio: false },
    { profile: "invalid" },
    null,
  ])(
    "rejects incomplete or foreign-user data instead of turning missing bio into null",
    async (profile) => {
      const guard = createProfileReadGuard();
      fetchMock.mockResolvedValue(Response.json({ profile }));
      await expect(fetchEditableProfile("self", guard, guard.beginRead())).rejects.toThrow(
        "Incomplete profile"
      );
      expect(guard.canEdit()).toBe(false);
    }
  );

  it("accepts explicitly cleared persisted fields", async () => {
    const guard = createProfileReadGuard();
    const profile = { ...savedProfile, display_name: null, bio: null };
    fetchMock.mockResolvedValue(Response.json({ profile }));
    expect(await fetchEditableProfile("self", guard, guard.beginRead())).toEqual(profile);
    expect(guard.canEdit()).toBe(true);
  });

  it("ignores a slow older GET that resolves after a successful retry", async () => {
    const oldResponse = deferredResponse();
    const guard = createProfileReadGuard();
    fetchMock
      .mockReturnValueOnce(oldResponse.promise)
      .mockResolvedValueOnce(Response.json({ profile: savedProfile }));
    const oldRead = guard.beginRead();
    const first = fetchEditableProfile("self", guard, oldRead);
    const latestRead = guard.beginRead();
    const latest = await fetchEditableProfile("self", guard, latestRead);
    expect(latest).toEqual(savedProfile);
    expect(oldRead.signal.aborted).toBe(true);
    // Deliberately emulate a transport/parser which finishes despite abort.
    oldResponse.resolve(Response.json({ profile: { ...savedProfile, bio: "obsolete biography" } }));
    expect(await first).toBeNull();
    expect(guard.canEdit()).toBe(true);
    expect(guard.isCurrent(latestRead)).toBe(true);
  });

  it("discards a response invalidated by an edit or write before it can be applied", async () => {
    const response = deferredResponse();
    const guard = createProfileReadGuard();
    fetchMock.mockReturnValue(response.promise);
    const read = guard.beginRead();
    const loading = fetchEditableProfile("self", guard, read);
    guard.invalidate();
    response.resolve(Response.json({ profile: savedProfile }));
    expect(await loading).toBeNull();
    expect(read.signal.aborted).toBe(true);
    expect(guard.canEdit()).toBe(false);
  });

  it("keeps retry loading read-only and ignores a cancelled read", async () => {
    const guard = createProfileReadGuard();
    fetchMock.mockResolvedValueOnce(Response.json({ profile: savedProfile }));
    await fetchEditableProfile("self", guard, guard.beginRead());
    expect(guard.canEdit()).toBe(true);
    const response = deferredResponse();
    fetchMock.mockReturnValueOnce(response.promise);
    const retry = guard.beginRead();
    const loading = fetchEditableProfile("self", guard, retry);
    expect(guard.canEdit()).toBe(false);
    guard.cancelRead(retry);
    response.resolve(Response.json({ profile: savedProfile }));
    expect(await loading).toBeNull();
    expect(guard.canEdit()).toBe(false);
  });

  it("does not let cleanup of an older effect cancel the latest completed read", async () => {
    const guard = createProfileReadGuard();
    const oldRead = guard.beginRead();
    const latestRead = guard.beginRead();
    fetchMock.mockResolvedValue(Response.json({ profile: savedProfile }));
    await fetchEditableProfile("self", guard, latestRead);
    guard.cancelRead(oldRead);
    expect(guard.canEdit()).toBe(true);
    expect(guard.isCurrent(latestRead)).toBe(true);
  });

  it("times out an unresponsive transport without invalidating the editable read", async () => {
    vi.useFakeTimers();
    const response = deferredResponse();
    fetchMock.mockReturnValue(response.promise);
    const guard = createProfileReadGuard();
    const read = guard.beginRead();
    const removeListener = vi.spyOn(read.signal, "removeEventListener");
    const loading = fetchEditableProfile("self", guard, read);
    const rejected = expect(loading).rejects.toMatchObject({ name: "TimeoutError" });
    const requestSignal = fetchMock.mock.calls[0][1].signal as AbortSignal;

    await vi.advanceTimersByTimeAsync(9_999);
    expect(requestSignal.aborted).toBe(false);
    expect(guard.canEdit()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await rejected;

    expect(requestSignal.aborted).toBe(true);
    expect(read.signal.aborted).toBe(false);
    expect(guard.isCurrent(read)).toBe(true);
    expect(guard.canEdit()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(removeListener).toHaveBeenCalledWith("abort", expect.any(Function));
    // A transport that ignores abort cannot later turn the failed load into editable data.
    response.resolve(Response.json({ profile: savedProfile }));
    await vi.advanceTimersByTimeAsync(0);
    expect(guard.canEdit()).toBe(false);
  });

  it("applies the deadline to a stalled response body as well as fetch", async () => {
    vi.useFakeTimers();
    const json = vi.fn(() => new Promise<unknown>(() => {}));
    fetchMock.mockResolvedValue({ ok: true, json });
    const guard = createProfileReadGuard();
    const read = guard.beginRead();
    const loading = fetchEditableProfile("self", guard, read);
    const rejected = expect(loading).rejects.toMatchObject({ name: "TimeoutError" });
    await vi.advanceTimersByTimeAsync(0);
    expect(json).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(10_000);
    await rejected;
    expect(read.signal.aborted).toBe(false);
    expect(guard.isCurrent(read)).toBe(true);
    expect(guard.canEdit()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("settles cancellation promptly even when transport ignores its abort signal", async () => {
    vi.useFakeTimers();
    fetchMock.mockReturnValue(new Promise<Response>(() => {}));
    const guard = createProfileReadGuard();
    const read = guard.beginRead();
    const removeListener = vi.spyOn(read.signal, "removeEventListener");
    const loading = fetchEditableProfile("self", guard, read);
    const requestSignal = fetchMock.mock.calls[0][1].signal as AbortSignal;
    guard.cancelRead(read);
    expect(await loading).toBeNull();
    expect(requestSignal.aborted).toBe(true);
    expect(read.signal.aborted).toBe(true);
    expect(guard.canEdit()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(removeListener).toHaveBeenCalledWith("abort", expect.any(Function));
  });

  it("cleans its deadline and cancellation listener after a successful response", async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValue(Response.json({ profile: savedProfile }));
    const guard = createProfileReadGuard();
    const read = guard.beginRead();
    const removeListener = vi.spyOn(read.signal, "removeEventListener");
    expect(await fetchEditableProfile("self", guard, read)).toEqual(savedProfile);
    const requestSignal = fetchMock.mock.calls[0][1].signal as AbortSignal;
    expect(guard.canEdit()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(removeListener).toHaveBeenCalledWith("abort", expect.any(Function));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(requestSignal.aborted).toBe(false);
    expect(guard.canEdit()).toBe(true);
  });

  it("cleans its deadline after an early HTTP failure", async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValue(Response.json({ error: "unavailable" }, { status: 503 }));
    const guard = createProfileReadGuard();
    const read = guard.beginRead();
    const removeListener = vi.spyOn(read.signal, "removeEventListener");
    await expect(fetchEditableProfile("self", guard, read)).rejects.toThrow(
      "Profile request failed"
    );
    expect(vi.getTimerCount()).toBe(0);
    expect(removeListener).toHaveBeenCalledWith("abort", expect.any(Function));
    expect(guard.isCurrent(read)).toBe(true);
    expect(guard.canEdit()).toBe(false);
  });
});
