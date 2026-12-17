import "core-js/modules/es.map.group-by.js";
import "core-js/modules/es.promise.with-resolvers.js";
import "core-js/modules/web.url.can-parse.js";
import { installAbortSignalAny } from "../../../../compat/abortSignal";

installAbortSignalAny();

// Chromium 124 以前，超时和手动取消可能都返回 AbortError。保留原生计时，只修正超时原因。
const nativeTimeout = globalThis.AbortSignal?.timeout;
if (typeof nativeTimeout === "function") {
  const probe = nativeTimeout(0);
  probe.addEventListener("abort", () => {
    if (probe.reason?.name !== "AbortError") return;
    AbortSignal.timeout = function timeout(milliseconds) {
      const timer = nativeTimeout(milliseconds);
      const controller = new AbortController();
      timer.addEventListener("abort", () => controller.abort(new DOMException(timer.reason.message, "TimeoutError")), { once: true });
      return controller.signal;
    };
  }, { once: true });
}
