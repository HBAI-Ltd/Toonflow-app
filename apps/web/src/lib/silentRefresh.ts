export type RefreshState = "idle" | "running" | "ok" | "error";

export interface SilentRefreshOptions {
  intervalMs?: number;
  immediate?: boolean;
  onError?: (error: unknown) => void;
  onStateChange?: (state: RefreshState) => void;
}

export interface SilentRefresh {
  start(): void;
  stop(): void;
  refresh(): Promise<void>;
  readonly running: boolean;
}

export default function createSilentRefresh(run: () => Promise<void>, options: SilentRefreshOptions = {}): SilentRefresh {
  const intervalMs = options.intervalMs ?? 120_000;
  let timer: ReturnType<typeof setInterval> | undefined;
  let running = false;
  let disposed = false;

  const isVisible = () => typeof document === "undefined" || document.visibilityState === "visible";
  const setState = (state: RefreshState) => options.onStateChange?.(state);

  async function refresh() {
    if (running || disposed || !isVisible()) return;
    running = true;
    setState("running");
    try {
      await run();
      if (!disposed) setState("ok");
    } catch (error) {
      if (!disposed) {
        setState("error");
        options.onError?.(error);
      }
    } finally {
      running = false;
    }
  }

  function handleVisibility() {
    if (isVisible()) void refresh();
  }

  function start() {
    if (timer || disposed) return;
    timer = setInterval(() => { void refresh(); }, intervalMs);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", handleVisibility);
    if (options.immediate) void refresh();
  }

  function stop() {
    disposed = true;
    if (timer) {
      clearInterval(timer);
      timer = undefined;
    }
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", handleVisibility);
  }

  return {
    start,
    stop,
    refresh,
    get running() {
      return running;
    },
  };
}