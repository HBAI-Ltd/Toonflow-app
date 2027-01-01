import { generationPrompt } from "../generationPrompt";
import { edges, flowEdges, flowPosition, num, record, str } from "../parse";
import type { Page } from "@toonflow/tool-browser/host";
import type { Adapter, CanvasResponse, ProjectCanvas, SourceNode } from "../types";

const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const canvasPath = new RegExp("^/(?:[a-z]{2}(?:-[a-z]{2,4})?/)?canvas/(" + uuid + ")/?$", "i");
const versionPath = new RegExp("^/api/flow/" + uuid + "/versions/" + uuid + "$", "i");

function projectId(current: URL) {
  if (current.origin !== "https://higgsfield.ai" || current.username || current.password) return;
  return canvasPath.exec(current.pathname)?.[1];
}

function name(model: string, resolution: string, ratio: string, duration: string) {
  return [model, resolution, ratio, duration].filter(Boolean).join(" · ");
}

function bindPrompt(source: SourceNode, target: SourceNode) {
  if (source.kind === "text" && target.kind === "video" && !target.prompt && /^[\w-]+$/.test(source.id)) {
    target.prompt = `{{node:${source.id}}}`;
  }
}

export function readHiggsfieldVersion(current: URL, responses: CanvasResponse[]): ProjectCanvas | undefined {
  const project = projectId(current);
  const versions = current.searchParams.getAll("canvasVersionId");
  if (!project || !versions.length) return;

  // 打开历史面板也会预加载其他快照，只有地址中明确选中的版本可以作为导入来源。
  const version = versions[0];
  const path = "/api/flow/" + project + "/versions/" + version;
  const response = responses.findLast(({ url }) => adapter.accept(url) && url.pathname === path);
  const body = record(response?.body);
  const graph = record(body.graph_data);
  if (versions.length !== 1 || body.id !== version || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) {
    throw Object.assign(new Error("未读到选中的 Higgsfield 版本，请重新打开该版本并等待加载完成。"), { status: 409 });
  }
  const nodes: SourceNode[] = [];
  for (const item of graph.nodes) {
    const node = record(item);
    const data = record(node.data);
    const input = record(data.input);
    const position = record(node.position);
    const style = record(node.style);
    const rect = { x: num(position.x), y: num(position.y), width: num(style.width), height: num(style.height) };
    if (node.type === "prompt") {
      nodes.push({ id: str(node.id), kind: "text", ...rect, name: "提示词", text: generationPrompt(input.text) });
      continue;
    }
    // 只接收有明确输出类型的结构，其他画布整体交回通用检测，避免部分节点覆盖完整页面结果。
    if (node.type !== "generate" || input.mode !== "t2v") return;
    const duration = num(input.duration);
    nodes.push({
      id: str(node.id), kind: "video", ...rect, generator: true, prompt: generationPrompt(input.text, input.prompt, data.prompt),
      name: name(str(data.generation_type), str(input.resolution), str(input.aspect_ratio), duration > 0 ? duration + "s" : ""),
    });
  }
  const byId = new Map(nodes.map(node => [node.id, node]));
  for (const raw of graph.edges) {
    const edge = record(raw);
    if (edge.sourceHandle !== "text" || edge.targetHandle !== "prompt") continue;
    const source = byId.get(str(edge.source));
    const target = byId.get(str(edge.target));
    if (source && target) bindPrompt(source, target);
  }
  const warnings = ["正在导入所选的 Higgsfield 历史版本。"];
  if (Object.keys(record(graph.results)).length || Object.keys(record(graph.node_history)).length) {
    warnings.push("仅导入此版本中已加载并可核对的素材，生成历史不会导入。");
  }
  return { nodes, edges: edges(graph.edges), warnings };
}

// 实时画布默认用 WebGL 画线。只在画布内派发悬停事件，核对实际 SVG 的两端，不能凭端口数量猜连接。
async function promptConnection(page: Page, source: string, target: string) {
  return page.$eval(".react-flow", async (root, source, target) => {
    const doc = root.ownerDocument;
    const view = doc.defaultView;
    if (!view) return false;
    const port = (id: string, handle: string) => {
      for (const el of root.querySelectorAll(".react-flow__handle.canvas-port--connected")) {
        if (el.getAttribute("data-nodeid") !== id || el.getAttribute("data-handleid") !== handle) continue;
        const box = el.getBoundingClientRect();
        if (box.width && box.height) return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      }
    };
    const start = port(source, "text");
    const end = port(target, "prompt");
    if (!start || !end) return false;
    const hover = (x: number, y: number) => {
      const el = doc.elementFromPoint(x, y);
      if (!el || !root.contains(el)) return;
      const event = { clientX: x, clientY: y, bubbles: true };
      el.dispatchEvent(new view.PointerEvent("pointermove", { ...event, pointerType: "mouse", isPrimary: true, pointerId: 1 }));
      el.dispatchEvent(new view.MouseEvent("mousemove", event));
    };
    hover((start.x + end.x) / 2, (start.y + end.y) / 2);
    try {
      for (let i = 0; i < 5; i++) {
        await new Promise(resolve => setTimeout(resolve, 60));
        for (const path of root.querySelectorAll("path.canvas-interactive-edge-overlay__path")) {
          const matrix = path.getScreenCTM();
          if (!matrix) continue;
          const from = path.getPointAtLength(0).matrixTransform(matrix);
          const to = path.getPointAtLength(path.getTotalLength()).matrixTransform(matrix);
          if (Math.hypot(from.x - start.x, from.y - start.y) <= 1 && Math.hypot(to.x - end.x, to.y - end.y) <= 1) return true;
        }
      }
      return false;
    } finally {
      hover(end.x, end.y);
    }
  }, source, target);
}

// 服务端无全局 DOM 类型，仅声明本次页面读取所需的属性。
type Element = {
  style: { transform: string; width: string; height: string };
  innerText?: string;
  currentSrc?: string;
  src?: string;
  getAttribute(key: string): string | null;
  getBoundingClientRect(): { width: number; height: number };
  matches(selector: string): boolean;
  closest(selector: string): Element | null;
  querySelector(selector: string): Element | null;
  querySelectorAll(selector: string): ArrayLike<Element>;
};

const adapter: Adapter = {
  accept(url) {
    return url.origin === "https://canvas-worker.higgsfield.ai" && !url.username && !url.password && versionPath.test(url.pathname);
  },
  async read({ page, current, responses }) {
    if (!projectId(current)) return;
    if (current.searchParams.has("canvasVersionId")) return readHiggsfieldVersion(current, responses);

    // WebGL 实时画布仅在用户选中节点时挂载控件。只读已展开的内容，不触发选中、播放或切换版本。
    const mounted = await page.$$eval(".react-flow__node,.react-flow__node-generate[data-id],[data-node-id]", (elements: Element[]) => {
      const visible = (el: Element) => {
        const box = el.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && !el.closest("[hidden],[aria-hidden=true]");
      };
      return elements.filter(visible).map(el => {
        if (!el.matches(".react-flow__node-generate[data-id],.react-flow__node-prompt[data-id]")) return;
        const labels = Array.from(el.querySelectorAll("button")).filter(visible).map(item => item.innerText?.trim() ?? "");
        const model = el.querySelector('[aria-label^="Select model, current model "]')?.getAttribute("aria-label");
        const video = el.querySelector("video");
        return {
          id: el.getAttribute("data-id"), textNode: el.matches(".react-flow__node-prompt"),
          transform: el.style.transform, width: el.style.width, height: el.style.height,
          model: model?.slice("Select model, current model ".length).trim(),
          resolution: labels.find(label => /^\d+p$/i.test(label)), ratio: labels.find(label => /^\d+:\d+$/.test(label)),
          duration: labels.find(label => /^\d+(?:\.\d+)?s$/i.test(label)),
          prompt: el.querySelector('[role="textbox"]')?.innerText?.trim(),
          asset: video?.currentSrc || video?.src || video?.querySelector("source")?.src,
        };
      });
    });
    if (!mounted.length) {
      throw Object.assign(new Error("请在 Higgsfield 画布上选中节点，或在版本历史中打开要导入的版本，再检测画布。"), { status: 422 });
    }
    const nodes: SourceNode[] = [];
    for (const item of mounted) {
      if (!item?.id) continue;
      const rect = { ...flowPosition(item.transform), width: num(item.width), height: num(item.height) };
      if (item.textNode) {
        if (item.prompt) nodes.push({ id: item.id, kind: "text", ...rect, name: "提示词", text: item.prompt });
        continue;
      }
      if (!item.model || !item.duration || !item.resolution || !item.ratio) continue;
      nodes.push({
        id: item.id, kind: "video", ...rect, generator: true, asset: item.asset, prompt: item.prompt,
        name: name(item.model, item.resolution, item.ratio, item.duration),
      });
    }
    if (!nodes.length) return;
    const warnings = ["Higgsfield 实时画布仅能检测已显示的节点和素材。需要核对完整结构时，请打开对应的历史版本后再检测。"];
    const links = await flowEdges(page, warnings);
    const prompts = nodes.filter(node => node.kind === "text");
    const videos = nodes.filter(node => node.kind === "video" && !node.prompt);
    // ACT: 实时模式仅核对同时挂载的一对提示词和视频。多节点关系使用明确选中的版本快照。
    if (!links.length && prompts.length === 1 && videos.length === 1) {
      const source = prompts[0];
      const target = videos[0];
      if (await promptConnection(page, source.id, target.id)) {
        links.push({ source: source.id, target: target.id });
        bindPrompt(source, target);
      }
    }
    return { nodes, edges: links, warnings };
  },
};

export default adapter;
