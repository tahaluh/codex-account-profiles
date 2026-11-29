export interface LoginActions<T> {
  verify(signal: AbortSignal): Promise<T | undefined>;
  finalize(identity: T, signal: AbortSignal): Promise<void>;
  discard(error?: unknown): Promise<void>;
  stopWatching(): void;
}

export function loginCompletion<T>(actions: LoginActions<T>) {
  const controller = new AbortController();
  const { signal } = controller;
  let inFlight: Promise<boolean> | undefined;
  let terminalFinished: Promise<void> | undefined;
  let settled = false;
  let verificationError: unknown;

  async function settle(identity?: T, error?: unknown): Promise<void> {
    if (settled) return;
    settled = true;
    actions.stopWatching();
    if (identity !== undefined && !signal.aborted) {
      try {
        await actions.finalize(identity, signal);
        return;
      } catch (failure) { error = failure; }
    }
    await actions.discard(error);
  }

  function check(): Promise<boolean> {
    if (settled || signal.aborted) return Promise.resolve(true);
    inFlight ??= Promise.resolve().then(async () => {
      let identity: T | undefined;
      try { identity = await actions.verify(signal); }
      catch (error) { verificationError = error; }
      if (identity === undefined || signal.aborted) return false;
      await settle(identity);
      return true;
    }).finally(() => { inFlight = undefined; });
    return inFlight;
  }

  return {
    poll: () => terminalFinished ? terminalFinished : check().then(() => undefined),
    close: () => terminalFinished ??= (async () => {
      const checking = inFlight;
      // The in-progress check may have read credentials before login completed.
      if (checking && await checking) return;
      if (!await check()) await settle(undefined, verificationError);
    })(),
    cancel: async () => {
      controller.abort();
      try { await inFlight; }
      finally { await settle(); }
    },
  };
}
