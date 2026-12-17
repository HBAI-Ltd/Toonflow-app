import { locale, translate } from "@toonflow/i18n/vue";

// 宿主不转换 nodeScaffold 的源码，文案显式翻译；保留错误类型，原始错误放在 cause 里。主动取消等其他错误原样返回。
function networkError(error: unknown) {
  if (error instanceof TypeError) return new TypeError(translate("请求失败，请检查网络连接"), { cause: error });
  if (error instanceof DOMException && error.name === "TimeoutError") return new DOMException(translate("请求超时，请重试"), "TimeoutError");
  return error;
}

/**
 * 节点与共享组件发出的 fetch 统一走这里：断网、服务停了、超时，把浏览器的英文原文（Failed to fetch、network error、
 * signal timed out 等）换成和宿主请求层一致的说明。既包括没有收到响应，也包括读响应体（流式输出、大文件）时连接断开；
 * 主动取消原样抛出，状态码、响应头和响应内容不变。
 */
export async function nodeFetch(input: RequestInfo | URL, init?: RequestInit) {
  let response: Response;
  try {
    if (typeof window !== "undefined") {
      const request = input instanceof Request ? input : undefined;
      const url = new URL(request?.url ?? String(input), window.location.href);
      if (url.origin === window.location.origin && url.pathname.startsWith("/api/")) {
        const headers = new Headers(init?.headers ?? request?.headers);
        headers.set("Accept-Language", locale.value);
        init = { ...init, headers };
      }
    }
    response = await fetch(input, init);
  }
  catch (error) { throw networkError(error); }
  if (!response.body) return response;
  // 响应体包一层，只转换读取原响应体本身抛出的错误，调用方代码里的 TypeError 不会被说成网络问题。
  // 新响应不带 url、redirected，调用方用不到。
  const reader = response.body.getReader();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await reader.read();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (error) { controller.error(networkError(error)); }
    },
    cancel: reason => reader.cancel(reason),
  });
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}
