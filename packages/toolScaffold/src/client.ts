import * as vueRuntime from "vue";
import * as elementPlusRuntime from "element-plus";
import axios from "axios";
import formCreate from "@form-create/element-ui";
import { createTranslator } from "@toonflow/i18n/vue";
import { unavailablePluginDB, type PluginDB } from "@toonflow/plugin-server/pluginDB";
import type { Component, InjectionKey } from "vue";

export { createBrowserAsr, isBrowserAsrSupported, isBrowserAudioAsrSupported, transcribeBrowserAudio } from "@toonflow/asr";
export * from "@toonflow/plugin-server/localModelClient";
export type { BrowserAsrState, BrowserAsrResult, BrowserAsrError, BrowserAsrOptions, BrowserAudioAsrOptions } from "@toonflow/asr";

type ToolRenderer = { name: string; tools: string[]; url: string };
const toolDBKey: InjectionKey<PluginDB> = Symbol.for("toonflow.toolDB");

export function useToolDB(): PluginDB {
  return vueRuntime.inject(toolDBKey, unavailablePluginDB);
}

const toolWindow = window as typeof window & {
  toonflowToolHost?: { vue: typeof vueRuntime; elementPlus: typeof elementPlusRuntime; axios: typeof axios; formCreate: typeof formCreate; i18n: { createTranslator: typeof createTranslator }; markdown?: Component };
  toonflowToolViews?: Record<string, Record<string, Component>>;
};
toolWindow.toonflowToolHost = { vue: vueRuntime, elementPlus: elementPlusRuntime, axios, formCreate, i18n: { createTranslator } };
// 宿主在加载工具界面之前注入 Markdown 组件，工具卡片无需各自打包渲染器。
export function setToolHostMarkdown(component: Component) {
  if (toolWindow.toonflowToolHost) toolWindow.toonflowToolHost.markdown = component;
}
const componentLoads = new Map<string, { name: string; pending: Promise<Record<string, Component>>; components: Map<string, Component> }>();
let rendererRequest: Promise<ToolRenderer[]> | undefined;
const queues = new Map<string, Promise<void>>();
let generation = 0;

function removeViews(name: string) {
  delete toolWindow.toonflowToolViews?.[name];
  document.getElementById("toonflowToolStyle:" + name)?.remove();
}

function discard(url: string) {
  const load = componentLoads.get(url);
  if (!load) return;
  componentLoads.delete(url);
  removeViews(load.name);
}

export function invalidateToolComponents(name?: string) {
  generation++;
  rendererRequest = undefined;
  for (const [url, load] of componentLoads) if (!name || load.name === name) discard(url);
}

export function getCachedToolComponent(toolName: string): Component | undefined {
  // ACT: 仅同步复用组件定义；调用方仍异步复核启用状态与版本，不保留组件实例。
  for (const load of componentLoads.values()) {
    const component = load.components.get(toolName);
    if (component) return component;
  }
}

export async function loadToolComponent(toolName: string, createDB: (name: string) => PluginDB, apiBase = ""): Promise<Component | undefined> {
  // ACT: 只合并并发查询；新卡片重新查询安装状态，组件按内容版本复用。
  const current = generation;
  rendererRequest ??= axios.get<{ code: number; data: ToolRenderer[]; message?: string }>("/api/tools/renderers")
    .then(({ data }) => {
      if (generation !== current) return [];
      if (data.code !== 200 || !Array.isArray(data.data)) throw new Error(data.message || "工具界面列表无效");
      const urls = new Set(data.data.map(renderer => renderer?.url));
      for (const url of componentLoads.keys()) {
        if (!urls.has(url)) discard(url);
      }
      return data.data;
    }).finally(() => { if (generation === current) rendererRequest = undefined; });
  const matches = (await rendererRequest).filter(item => Array.isArray(item?.tools) && item.tools.includes(toolName));
  if (generation !== current) return;
  if (matches.length > 1) {
    for (const renderer of matches) discard(renderer.url);
    throw new Error(`工具界面名称重复：${toolName}`);
  }
  const renderer = matches[0];
  if (!renderer) return;
  if (!/^[a-z][a-zA-Z0-9]*$/.test(renderer.name) ||
    !new RegExp(`^/api/tools/client\\?name=${renderer.name}&version=[a-f0-9]{64}$`).test(renderer.url)) {
    throw new Error("工具界面地址无效");
  }
  let load = componentLoads.get(renderer.url);
  if (!load) {
    // 同名包的旧请求必须先结束，防止迟到的脚本覆盖新版导出或样式。
    const previous = queues.get(renderer.name) ?? Promise.resolve();
    const pending: Promise<Record<string, Component>> = previous.then(() => new Promise<Record<string, Component>>((resolve, reject) => {
      if (componentLoads.get(renderer.url)?.pending !== pending) return resolve({});
      removeViews(renderer.name);
      const script = document.createElement("script");
      script.src = apiBase + renderer.url;
      script.onload = () => {
        script.remove();
        if (componentLoads.get(renderer.url)?.pending !== pending) {
          removeViews(renderer.name);
          return resolve({});
        }
        const components = toolWindow.toonflowToolViews?.[renderer.name];
        if (!components || typeof components !== "object") reject(new Error(`工具包未导出界面：${renderer.name}`));
        else resolve(components);
      };
      script.onerror = () => { script.remove(); reject(new Error("工具界面脚本加载失败")); };
      document.head.append(script);
    })).catch(error => {
      if (componentLoads.get(renderer.url)?.pending === pending) discard(renderer.url);
      throw error;
    });
    const queue = pending.then(() => {}, () => {}).finally(() => {
      if (queues.get(renderer.name) === queue) queues.delete(renderer.name);
    });
    queues.set(renderer.name, queue);
    load = { name: renderer.name, pending, components: new Map() };
    componentLoads.set(renderer.url, load);
  }
  const components = await load.pending;
  if (componentLoads.get(renderer.url) !== load) return;
  const cached = load.components.get(toolName);
  if (cached) return cached;
  const component = Object.hasOwn(components, toolName) ? components[toolName] : undefined;
  if (!component || (typeof component !== "object" && typeof component !== "function")) {
    throw new Error(`工具包未导出 ${toolName} 组件`);
  }
  // 按已启用的工具包绑定身份。每张卡片独立跟踪读取版本，只缓存组件定义。
  const view = vueRuntime.markRaw(vueRuntime.defineComponent({
    inheritAttrs: false,
    setup(_, { attrs, slots }) {
      vueRuntime.provide(toolDBKey, createDB(renderer.name));
      return () => vueRuntime.h(component, attrs, slots);
    },
  }));
  load.components.set(toolName, view);
  return view;
}
