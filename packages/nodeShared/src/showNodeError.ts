import { h, shallowReactive } from "vue";
import { ElNotification } from "element-plus";
import nodeError from "./components/nodeError.vue";
import nodeErrorStack from "./components/nodeErrorStack.vue";

export interface NodeErrorItem {
  id: symbol;
  title: string;
  message: string;
  sourceModelLabel?: string;
  controller: AbortController;
  source?: { label: string; locate: () => Promise<void>; isCurrent?: () => boolean };
}

// ACT: 每个节点插件各自打包一份本模块，打开中的错误列表挂在 window 上，所有节点的常驻错误才能叠进同一条通知。
const sharedWindow = window as Window & { toonflowNodeErrors?: NodeErrorItem[] };
// 没人动过的错误通知在最后一条错误出现后多久自动关闭。
const errorLifetime = 10000;

export function nodeErrorMessage(error: unknown, fallback: string) {
  const detail = (error as { response?: { data?: { message?: unknown } } } | null)?.response?.data?.message;
  if (typeof detail === "string" && detail.trim()) return detail;
  const message = error instanceof Error ? error.message : error;
  return typeof message === "string" && message.trim() ? message : fallback;
}

export function showNodeError(error: unknown, title: string, sourceModelLabel?: string, source?: NodeErrorItem["source"]) {
  if (error instanceof Error && error.name === "AbortError") return;
  const failure = error as { code?: unknown; data?: { code?: unknown }; response?: { data?: { data?: { code?: unknown } } } } | null;
  const missingFfmpeg = (failure?.response?.data?.data?.code ?? failure?.data?.code ?? failure?.code) === "FFMPEG_REQUIRED";
  if (missingFfmpeg && !window.dispatchEvent(new Event("toonflow:ffmpeg-required", { cancelable: true }))) return;
  const item: NodeErrorItem = { id: Symbol(), title, message: nodeErrorMessage(error, title), sourceModelLabel, source, controller: new AbortController() };
  if (missingFfmpeg) {
    ElNotification({
      title,
      type: "error",
      duration: 5000,
      customClass: "nodeErrorNotification",
      message: h(nodeError, { message: item.message, context: title, sourceModelLabel, signal: item.controller.signal }),
      onClose: () => item.controller.abort(),
    });
    return;
  }
  if (sharedWindow.toonflowNodeErrors) return void sharedWindow.toonflowNodeErrors.push(item);
  const items = shallowReactive([item]);
  sharedWindow.toonflowNodeErrors = items;
  // ACT: 每秒检查一次，通知关掉就停：离开当前页面（例如从项目回到首页）时关闭；没人动过的在最后一条错误出现后
  // errorLifetime 关闭，鼠标停在上面时不关；点过、按过键的（例如正在用 AI 解释）留到手动关闭或离开页面。
  // 新错误由别的节点插件的同一段代码叠进 items，这里按数量变化判断有没有新错误。
  const page = () => location.pathname + location.hash.replace(/\?.*$/, "");
  const openedPage = page();
  let count = items.length;
  let lastChange = Date.now();
  let hovered = false;
  let engaged = false;
  const timer = setInterval(() => {
    if (items.length !== count) {
      count = items.length;
      lastChange = Date.now();
    }
    if (page() !== openedPage || !hovered && !engaged && Date.now() - lastChange >= errorLifetime) notice.close();
  }, 1000);
  const engage = () => { engaged = true; };
  const notice = ElNotification({
    duration: 0,
    showClose: false,
    customClass: "nodeErrorNotification nodeErrorStackNotification",
    message: h(nodeErrorStack, {
      items,
      onRemove: (target: NodeErrorItem) => {
        const index = items.indexOf(target);
        if (index < 0) return;
        if (items.length === 1) return notice.close();
        target.controller.abort();
        items.splice(index, 1);
      },
      onCloseAll: () => notice.close(),
      // 落到卡片根元素上：悬停时暂停自动关闭，点击或按键后不再自动关闭。
      onPointerenter: () => { hovered = true; },
      onPointerleave: () => {
        hovered = false;
        lastChange = Date.now();
      },
      onPointerdown: engage,
      onKeydown: engage,
    }),
    onClose: () => {
      clearInterval(timer);
      if (sharedWindow.toonflowNodeErrors === items) delete sharedWindow.toonflowNodeErrors;
      for (const entry of items) entry.controller.abort();
    },
  });
}
