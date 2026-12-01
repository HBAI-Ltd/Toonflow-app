export interface RaceToken {
  readonly seq: number;
  readonly signal: AbortSignal;
  isCurrent(): boolean;
  abort(): void;
}

export interface RaceGuard {
  begin(scope?: string): RaceToken;
  cancel(scope?: string): void;
  dispose(): void;
}

export default function createRaceGuard(): RaceGuard {
  let counter = 0;
  const scopes = new Map<string, { seq: number; controller: AbortController }>();
  const scopeKey = (scope?: string) => scope ?? "default";

  function cancel(scope?: string) {
    const name = scopeKey(scope);
    const entry = scopes.get(name);
    if (!entry) return;
    entry.controller.abort();
    scopes.delete(name);
  }

  function begin(scope?: string): RaceToken {
    const name = scopeKey(scope);
    cancel(name);
    counter += 1;
    const seq = counter;
    const controller = new AbortController();
    scopes.set(name, { seq, controller });
    return {
      seq,
      signal: controller.signal,
      isCurrent: () => scopes.get(name)?.seq === seq,
      abort: () => {
        if (scopes.get(name)?.seq === seq) cancel(name);
        else controller.abort();
      },
    };
  }

  function dispose() {
    for (const name of [...scopes.keys()]) cancel(name);
  }

  return { begin, cancel, dispose };
}