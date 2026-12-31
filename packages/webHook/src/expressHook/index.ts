import { bodyParser, BrowserRequest, requestPath } from "./request";
import { BrowserResponse } from "./response";
import { createRouter, type Handler } from "./router";

export function createApplication() {
  const router = createRouter();
  const app = Object.assign(router, {
    locals: Object.create(null),
    fetch(request: Request): Promise<Response> {
      if (request.signal.aborted) return Promise.reject(request.signal.reason);
      const req = new BrowserRequest(request, app);
      const res = new BrowserResponse(req);
      router.handle(req, res, error => {
        if (res.headersSent) {
          if (error) res.destroy(error);
          return;
        }
        const status = (error as { status?: number } | undefined)?.status;
        const code = !error ? 404 : status && status >= 400 && status <= 599 ? status : 500;
        res.status(code).json({ code, data: null, message: !error ? "接口不存在" : code < 500 && error instanceof Error ? error.message : "请求处理失败" });
      });
      return res.response;
    },
    listen(...args: unknown[]) {
      const callback = args.at(-1);
      const stop = listen(app.fetch);
      if (typeof callback === "function") queueMicrotask(() => callback());
      return {
        close(done?: () => void) {
          stop();
          if (done) queueMicrotask(done);
        },
      };
    },
  });
  return app;
}

// ACT: 浏览器不监听 TCP 端口。只接管同源 /api 请求，静态资源和供应商请求仍交给浏览器。
export function listen(dispatch: (request: Request) => Promise<Response>, paths?: ReadonlySet<string>) {
  const root = new URL("/", location.href).href;
  function local(url: URL) {
    const path = requestPath(url);
    return url.href.startsWith(root) && (paths ? paths.has(path) : path === "/api" || path.startsWith("/api/"));
  }
  if ("clients" in globalThis && "registration" in globalThis) {
    const handle = (event: Event) => {
      const requestEvent = event as Event & { request: Request; respondWith(response: Promise<Response>): void };
      if (local(new URL(requestEvent.request.url))) requestEvent.respondWith(dispatch(requestEvent.request));
    };
    addEventListener("fetch", handle);
    return () => removeEventListener("fetch", handle);
  }
  const original = globalThis.fetch;
  const handle = ((input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (!local(url)) return original.call(globalThis, input, init);
    return dispatch(new Request(input, init));
  }) as typeof fetch;
  globalThis.fetch = handle;
  return () => { if (globalThis.fetch === handle) globalThis.fetch = original; };
}

export const json = bodyParser("application/json", "json");
export const raw = bodyParser("application/octet-stream", "raw");
export const text = bodyParser("text/plain", "text");
export const urlencoded = bodyParser("application/x-www-form-urlencoded", "urlencoded");
function serveStatic(): Handler { return (_req, _res, next) => next(); }
export { createRouter as Router, serveStatic as static };
export default Object.assign(createApplication, { createApplication, Router: createRouter, json, raw, text, urlencoded, static: serveStatic });
