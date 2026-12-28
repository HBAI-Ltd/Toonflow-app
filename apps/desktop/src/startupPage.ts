import { startupLog } from "./startupLog";

// 必须先于入口模块及其静态依赖执行。页面代码尚未加载时，仍能报告脚本错误。
export const startupPreload = String.raw`
  if (window === window.top && location.hostname === "127.0.0.1" && new URLSearchParams(location.search).get("desktop") === "1") {
    let errors = 0;
    let moduleErrors = 0;
    function report(stage, error, source) {
      try {
        const engine = navigator.userAgent.match(/Edg\/[\d.]+/) || navigator.userAgent.match(/Chrome\/[\d.]+/)
          || navigator.userAgent.match(/AppleWebKit\/[\d.]+/);
        window.__electrobunSendToHost?.({
          type: "startup", stage, elapsed: Math.round(performance.now()), hidden: document.hidden, engine: engine?.[0],
          name: error?.name, message: typeof error?.message === "string" ? error.message.slice(0, 240) : undefined,
          source: source || (typeof error?.stack === "string" ? error.stack.slice(0, 800) : undefined),
        });
      } catch { /* 诊断通道不可用时仍继续启动。 */ }
    }
    function scriptError(event) {
      if (event.target instanceof HTMLLinkElement && event.target.rel === "modulepreload") {
        if (moduleErrors++ < 3) report("modulePreload", null, event.target.href);
        return;
      }
      if (errors >= 5) return;
      if (event.target instanceof HTMLScriptElement) report("script", null, event.target.src);
      else if (event instanceof ErrorEvent) report("exception", event.error || event, event.filename + ":" + event.lineno + ":" + event.colno);
      else return;
      errors++;
    }
    function rejection(event) {
      if (errors++ < 5) report("rejection", event.reason);
    }
    function progress(event) {
      if (event.detail?.stage === "complete") {
        window.removeEventListener("error", scriptError, true);
        window.removeEventListener("unhandledrejection", rejection);
        window.removeEventListener("toonflow:startup", progress);
      } else if (event.detail) report(event.detail.stage, event.detail.error);
    }
    window.addEventListener("error", scriptError, true);
    window.addEventListener("unhandledrejection", rejection);
    window.addEventListener("toonflow:startup", progress);
    report("preload");
  }
`;

const stages = {
  preload: "预加载脚本已执行",
  entry: "入口模块已执行",
  session: "读取会话",
  modules: "加载应用模块",
  settings: "读取设置",
  root: "加载根组件",
  router: "等待初始路由",
  mount: "挂载界面",
  load: "等待页面资源",
  notify: "发送就绪通知",
  failed: "页面初始化失败",
  errorPage: "错误页已挂载，发送失败通知",
  errorPageFailed: "显示错误页或通知桌面失败",
  modulePreload: "模块预加载失败",
  script: "脚本加载失败",
  exception: "未捕获的脚本错误",
  rejection: "未处理的 Promise 拒绝",
};

// 消息来自 WebView，不接收任意日志行或完整堆栈。只取编译产物文件名及行列号。
export function logStartupPage(detail: Record<string, unknown>, remote: boolean) {
  const { stage, elapsed, engine, source, name, message } = detail;
  if (typeof stage !== "string" || !Object.hasOwn(stages, stage)) return;
  let text = stages[stage as keyof typeof stages];
  if (stage === "preload" && typeof engine === "string" && /^(Edg|Chrome|AppleWebKit)\/[\d.]{1,30}$/.test(engine)) text += " " + engine;
  if (stage === "preload" || stage === "mount") text += detail.hidden ? "（文档隐藏）" : "（文档可见）";
  const position = typeof source === "string" && source.slice(0, 800).match(/\/assets\/([\w.-]{1,100}\.js(?::\d{1,9}){0,2})/);
  if (position) text += " " + position[1];
  if (typeof name === "string" && /^[A-Za-z]{0,32}Error$/.test(name)) text += " " + name;
  // 只保留本机引擎的脚本诊断，不把服务端返回的业务错误、项目内容或远端文本落盘。
  const reason = !remote && (name === "TypeError" || name === "ReferenceError" || name === "SyntaxError")
    && typeof message === "string" ? message.slice(0, 240).replace(/"[^"]*(?:"|$)|(?<!\w)'[^']*(?:'|$)/g, "…") : undefined;
  // 主进程异步收到 WebView 消息，另记页面自身的时间，便于还原请求与脚本的先后顺序。
  const time = typeof elapsed === "number" && Number.isSafeInteger(elapsed) && elapsed >= 0 ? " +" + elapsed + "ms" : "";
  startupLog("页面" + time + " " + text, reason);
  return stage;
}
