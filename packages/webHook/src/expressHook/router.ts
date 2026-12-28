import { match, type MatchFunction } from "path-to-regexp";
import type { BrowserRequest } from "./request";
import type { BrowserResponse } from "./response";

type Next = (error?: unknown) => void;
export type Handler = (req: BrowserRequest, res: BrowserResponse, next: Next) => unknown;
type ErrorHandler = (error: unknown, ...args: Parameters<Handler>) => unknown;
type Callback = Handler | ErrorHandler;
type Path = string | string[];
type Layer = { method: string; matches: MatchFunction<BrowserRequest["params"]>; handler: Callback };

export function createRouter() {
  const layers: Layer[] = [];

  function handle(req: BrowserRequest, res: BrowserResponse, done: Next) {
    let index = 0;
    function dispatch(error?: unknown) {
      if (req.aborted) return;
      while (index < layers.length) {
        const { method, matches, handler } = layers[index++]!;
        if (method && method !== "*" && method !== req.method && !(method === "GET" && req.method === "HEAD")) continue;
        if ((handler.length === 4) !== Boolean(error)) continue;
        const { url, baseUrl, params } = req;
        let result;
        try { result = matches(req.path); }
        catch (cause) { error = Object.assign(new Error("无效的请求路径", { cause }), { status: 400 }); continue; }
        if (!result) continue;
        req.params = result.params;
        // use 挂载的子路由看到相对路径；回到父路由时还原，保留原查询串。
        if (!method && result.path) {
          const prefix = result.path.replace(/\/$/, "");
          req.baseUrl += prefix;
          req.url = url.slice(prefix.length);
          if (!req.url.startsWith("/")) req.url = "/" + req.url;
        }
        let called = false;
        const next: Next = cause => {
          if (called) return;
          called = true;
          req.params = params;
          if (!method && result.path) {
            req.url = url;
            req.baseUrl = baseUrl;
          }
          if (cause === "router") return done();
          if (cause === "route" && method) {
            while (layers[index]?.matches === matches) index++;
          }
          dispatch(cause === "route" ? undefined : cause);
        };
        try {
          const pending = error ? (handler as ErrorHandler)(error, req, res, next) : (handler as Handler)(req, res, next);
          if (pending instanceof Promise) void pending.catch(next);
        } catch (cause) { next(cause); }
        return;
      }
      done(error);
    }
    dispatch();
  }

  function register(method: string, path: Path, handlers: Callback[]) {
    const matches = !method && path === "/" ? () => ({ path: "", params: {} })
      : match<BrowserRequest["params"]>(path, { end: !!method });
    if (!handlers.length) throw new TypeError("缺少路由处理函数");
    for (const handler of handlers.flat()) {
      if (typeof handler !== "function") throw new TypeError("路由处理器必须是函数");
      layers.push({ method, matches, handler });
    }
    return router;
  }
  function route(method: string) {
    return (path: Path, ...handlers: Callback[]) => register(method, path, handlers);
  }
  const router = Object.assign(handle, {
    handle,
    use(path: Path | Callback, ...handlers: Callback[]) {
      return typeof path === "function" ? register("", "/", [path, ...handlers]) : register("", path, handlers);
    },
    get: route("GET"), post: route("POST"), put: route("PUT"), delete: route("DELETE"),
    patch: route("PATCH"), head: route("HEAD"), options: route("OPTIONS"), all: route("*"),
  });
  return router;
}
