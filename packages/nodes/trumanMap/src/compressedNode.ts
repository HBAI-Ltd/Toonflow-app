import { defineAsyncComponent, h, type Component, type SetupContext } from "vue";
import nodeOptions from "./nodeOptions";
import unpackWorker from "./unpackWorker.ts?worker&inline";

const host = globalThis as typeof globalThis & { toonflowNodes?: Record<string, Component>; toonflowTiptapHost?: unknown };

async function unpack(payload: string, compressedSize: number, scriptSize: number) {
  let worker: Worker;
  try { worker = new unpackWorker({ name: "trumanMap" }); }
  catch (cause) { throw new Error("无法启动白模预演解包线程，请检查浏览器是否允许 Web Worker", { cause }); }
  // ACT: WebView 若中途终止线程，可能没有错误事件。超时释放资源，允许重新打开。
  const task = Promise.withResolvers<Blob>();
  const timeout = setTimeout(() => task.reject(new Error("白模预演插件解包超时，请重试")), 60000);
  try {
    worker.onmessage = ({ data }) => task.resolve(data);
    worker.onmessageerror = () => task.reject(new Error("无法接收白模预演插件解包结果"));
    worker.onerror = event => task.reject(new Error(event.message || "白模预演插件解包失败，请重试"));
    worker.postMessage({ payload, compressedSize, scriptSize });
    return await task.promise;
  } finally {
    clearTimeout(timeout);
    worker.terminate();
  }
}

async function install(source: Blob, shell: Component) {
  // 下载完成到脚本真正执行之间也可能更新插件，执行前按外壳身份再核对一次。
  const script = Object.assign(document.createElement("script"), {
    isCurrent: () => host.toonflowNodes?.trumanMap === shell,
    installed: undefined as Component | undefined,
  });
  const url = URL.createObjectURL(new Blob([
    "if (document.currentScript.isCurrent()) {\n", source,
    "\ndocument.currentScript.installed = globalThis.toonflowNodes.trumanMap;\n}",
  ], { type: "text/javascript;charset=utf-8" }));
  try {
    await new Promise<void>((resolve, reject) => {
      script.onload = () => resolve();
      script.onerror = () => reject(new Error("白模预演插件脚本加载失败，请重试"));
      script.src = url;
      document.head.append(script);
    });
    const inner = script.installed;
    if (host.toonflowNodes?.trumanMap !== (inner ?? shell)) throw new Error("白模预演插件版本已撤下");
    if (!inner || inner === shell || !["object", "function"].includes(typeof inner)) throw new Error("白模预演解包后未注册节点组件");
    return inner;
  } finally {
    script.remove();
    URL.revokeObjectURL(url);
  }
}

export function registerNode(payload: string, compressedSize: number, scriptSize: number, tiptapHost: boolean) {
  let component: Component | undefined;
  let loading: Promise<void> | undefined;
  async function prepare() {
    if (tiptapHost && !host.toonflowTiptapHost) throw new Error("宿主未提前加载 toonflowTiptapHost（marked/DOMPurify），无法加载 TrumanMap");
    const source = await unpack(payload, compressedSize, scriptSize);
    component = await install(source, shell);
    payload = "";
  }
  function load() {
    if (!component) return loading ??= prepare().finally(() => { loading = undefined; });
  }
  const shell = {
    inheritAttrs: false,
    ...nodeOptions,
    load,
    setup(_props: unknown, { attrs, slots }: SetupContext) {
      // 宿主直接挂载外壳时也走同一条异步路径。
      const inner = component ?? defineAsyncComponent(async () => { await load(); return component!; });
      return () => h(inner, attrs, slots);
    },
  };
  (host.toonflowNodes ??= {}).trumanMap = shell;
}
