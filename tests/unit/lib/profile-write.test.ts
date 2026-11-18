import { describe, expect, it, vi } from "vitest";
import { createProfileWriteGuard, runProfileWrite } from "@/app/me/profile-write";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function harness() {
  const guard = createProfileWriteGuard();
  guard.syncOwner("A");
  const upload = deferred<string>();
  const ack = deferred<void>();
  const ui = { owner: "A", avatar: "original", busy: false };
  const successToast = vi.fn();
  const errorToast = vi.fn();
  const finish = vi.fn(() => {
    ui.busy = false;
  });
  const persist = vi.fn((_value: string, _owner: string) => ack.promise);
  const start = () =>
    runProfileWrite({
      guard,
      owner: "A",
      prepare: () => upload.promise,
      persist,
      onStart: () => {
        ui.busy = true;
      },
      onSuccess: (avatar) => {
        ui.avatar = avatar;
        successToast();
      },
      onError: errorToast,
      onFinish: finish,
    });
  const switchOwner = (owner: string) => {
    guard.syncOwner(owner);
    ui.owner = owner;
    ui.avatar = `${owner}-profile`;
    ui.busy = false;
  };
  return { guard, upload, ack, ui, successToast, errorToast, finish, persist, start, switchOwner };
}

describe("profile write operation continuations", () => {
  it("persists for the captured owner, then applies state, toast and cleanup", async () => {
    const h = harness();
    const running = h.start();
    h.upload.resolve("new-avatar");
    await Promise.resolve();
    expect(h.persist).toHaveBeenCalledWith("new-avatar", "A");
    expect(h.ui.avatar).toBe("original");
    h.ack.resolve();
    await running;
    expect(h.ui.avatar).toBe("new-avatar");
    expect(h.successToast).toHaveBeenCalledOnce();
    expect(h.finish).toHaveBeenCalledOnce();
    expect(h.ui.busy).toBe(false);
  });

  it("does not save or toast after switching accounts during avatar upload", async () => {
    const h = harness();
    const running = h.start();
    h.switchOwner("B");
    h.ui.busy = true; // B has already started its own operation.
    h.upload.resolve("A-avatar");
    await running;
    expect(h.persist).not.toHaveBeenCalled();
    expect(h.ui).toEqual({ owner: "B", avatar: "B-profile", busy: true });
    expect(h.successToast).not.toHaveBeenCalled();
    expect(h.errorToast).not.toHaveBeenCalled();
    expect(h.finish).not.toHaveBeenCalled();
  });

  it.each(["success", "failure"])("ignores a late save %s after B loaded", async (outcome) => {
    const h = harness();
    const running = h.start();
    h.upload.resolve("A-avatar");
    await Promise.resolve();
    expect(h.persist).toHaveBeenCalledOnce();
    h.switchOwner("B");
    h.ui.busy = true;
    if (outcome === "success") h.ack.resolve();
    else h.ack.reject(new Error("owner conflict"));
    await running;
    expect(h.ui).toEqual({ owner: "B", avatar: "B-profile", busy: true });
    expect(h.successToast).not.toHaveBeenCalled();
    expect(h.errorToast).not.toHaveBeenCalled();
    expect(h.finish).not.toHaveBeenCalled();
  });

  it("invalidates A's upload even when the account changes A → B → A", async () => {
    const h = harness();
    const running = h.start();
    h.switchOwner("B");
    h.switchOwner("A");
    h.upload.resolve("obsolete-A-avatar");
    await running;
    expect(h.persist).not.toHaveBeenCalled();
    expect(h.ui.avatar).toBe("A-profile");
    expect(h.successToast).not.toHaveBeenCalled();
  });

  it("invalidates previous operations in the same owner generation", async () => {
    const h = harness();
    const running = h.start();
    h.guard.begin("A");
    h.upload.resolve("obsolete-avatar");
    await running;
    expect(h.persist).not.toHaveBeenCalled();
    expect(h.finish).not.toHaveBeenCalled();
  });

  it("suppresses late upload errors and callbacks after unmount invalidation", async () => {
    const h = harness();
    const running = h.start();
    h.guard.invalidate();
    h.upload.reject(new Error("upload failed"));
    await running;
    expect(h.persist).not.toHaveBeenCalled();
    expect(h.errorToast).not.toHaveBeenCalled();
    expect(h.finish).not.toHaveBeenCalled();
  });

  it("rejects a stale event handler's owner before starting work", async () => {
    const h = harness();
    h.switchOwner("B");
    await h.start();
    expect(h.persist).not.toHaveBeenCalled();
    expect(h.ui.busy).toBe(false);
  });

  it("reports a current owner's failure and releases its busy state", async () => {
    const h = harness();
    const running = h.start();
    h.upload.reject(new Error("upload failed"));
    await running;
    expect(h.errorToast).toHaveBeenCalledOnce();
    expect(h.finish).toHaveBeenCalledOnce();
    expect(h.ui.busy).toBe(false);
  });
});
