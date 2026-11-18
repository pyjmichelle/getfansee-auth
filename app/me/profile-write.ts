/** Owner transitions and newer operations invalidate every continuation, including A → B → A. */
export function createProfileWriteGuard() {
  let owner: string | null = null;
  let generation = 0;
  return {
    syncOwner(nextOwner: string | null) {
      if (owner === nextOwner) return;
      owner = nextOwner;
      generation += 1;
    },
    invalidate() {
      generation += 1;
    },
    begin(expectedOwner: string) {
      if (owner !== expectedOwner) return null;
      const operationGeneration = ++generation;
      return { isCurrent: () => owner === expectedOwner && generation === operationGeneration };
    },
  };
}

/** Run the actual page write flow with checks on both sides of each asynchronous boundary. */
export async function runProfileWrite<T>(options: {
  guard: ReturnType<typeof createProfileWriteGuard>;
  owner: string;
  prepare: () => Promise<T>;
  persist: (value: T, owner: string) => Promise<void>;
  onStart: () => void;
  onSuccess: (value: T) => void;
  onError: (error: unknown) => void;
  onFinish: () => void;
}) {
  const operation = options.guard.begin(options.owner);
  if (!operation) return;
  options.onStart();
  try {
    const value = await options.prepare();
    if (!operation.isCurrent()) return;
    await options.persist(value, options.owner);
    if (!operation.isCurrent()) return;
    options.onSuccess(value);
  } catch (error) {
    if (operation.isCurrent()) options.onError(error);
  } finally {
    if (operation.isCurrent()) options.onFinish();
  }
}
