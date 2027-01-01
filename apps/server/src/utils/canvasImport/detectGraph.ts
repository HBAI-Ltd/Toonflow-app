import { z } from "zod";
import type { CanvasView } from "@toonflow/contracts/canvasImport";
import type { Page } from "@toonflow/tool-browser/host";
import { kind } from "./parse";
import { makeLocator, parseQueries, platformQueries, runQueries, type LocatorGroup, type QuerySelection } from "./locatorRules";
import type { PlatformRule } from "./ruleStore";
import type { SourceCanvas, SourceNode } from "./types";

const identities = ["data-node-id", "data-nodeid", "data-id", "data-block-id", "data-item-id", "data-uid", "data-key", "data-uuid", "id"] as const;
const endpoints = [
  ["data-source", "data-target"], ["data-source-id", "data-target-id"], ["data-sourcenode", "data-targetnode"],
  ["data-source-node-id", "data-target-node-id"], ["data-source-node", "data-target-node"], ["data-from", "data-to"], ["data-from-id", "data-to-id"], ["source", "target"],
] as const;

// 模型只看本次结构分组的编号和统计，属性名、类型均使用常量白名单，不传页面提供的任何原始值。
const index = z.number().int().min(0).max(63);
const count = z.number().int().min(0).max(8000);
export const graphSummarySchema = z.strictObject({
  nodes: z.array(z.strictObject({
    index, count, known: z.boolean(), selected: z.boolean(), identity: z.enum([...identities, "custom"]), positioned: count, media: count, text: count, connected: count,
    kind: z.enum(["text", "image", "video", "audio", "group"]),
  })).max(64),
  edges: z.array(z.strictObject({
    index, count, known: z.boolean(), selected: z.boolean(), connected: count, source: z.enum([...endpoints.map(pair => pair[0]), "aria-label", "custom"]),
    target: z.enum([...endpoints.map(pair => pair[1]), "aria-label", "custom"]),
  })).max(64),
});
export type GraphSummary = z.infer<typeof graphSummarySchema>;
type GraphResult = { canvas?: SourceCanvas; reused?: boolean; rule?: PlatformRule; reply?: string; view?: CanvasView };
type GraphOptions = {
  saved?: PlatformRule;
  suggest?: (summary: GraphSummary) => Promise<unknown>;
  preferSaved?: boolean;
  hasPreview: boolean;
};

// 服务端不全局启用 DOM 类型，只声明这次只读采集所需的浏览器接口。
type PageElement = {
  ownerDocument: { defaultView: { getComputedStyle(element: PageElement): {
    visibility: string; opacity: string; position: string; transform: string; getPropertyValue(key: string): string;
  } } };
  parentElement?: PageElement;
  tagName: string;
  offsetWidth: number;
  offsetHeight: number;
  textContent?: string;
  innerText?: string;
  currentSrc?: string;
  src?: string;
  value?: string;
  closest(selector: string): PageElement | null;
  matches(selector: string): boolean;
  querySelectorAll(selector: string): ArrayLike<PageElement>;
  querySelector(selector: string): PageElement | null;
  getAttribute(key: string): string | null;
  getAttributeNames(): string[];
  hasAttribute(key: string): boolean;
  getBoundingClientRect(): { left: number; top: number; width: number; height: number };
};

async function readStructure(page: Page) {
  return page.$eval("body", (body: PageElement, identities, endpoints) => {
    const rootSelector = [
      ".react-flow", ".vue-flow", ".infinite-flow", ".graph-canvas", ".flow-canvas", ".canvas-container", ".canvas-editor",
      ".canvas-viewport", "[data-flow-canvas]", "[data-canvas-id]", "[data-canvas-root]", "[data-canvas]", "[data-graph-id]",
    ].join(",");
    const knownNode = ".react-flow__node,.vue-flow__node,.infinite-flow__node,.canvas-node,.graph-node,[data-node-id],[data-nodeid],[data-node-type]:is([data-id],[id])";
    const knownEdge = ".react-flow__edge,.vue-flow__edge,.infinite-flow__edge,.canvas-edge,.graph-edge,[data-edge-id]";
    const promptField = "[data-node-prompt],.node-prompt,[data-prompt-editor]";
    const editorSelector = 'textarea,[contenteditable=true],.ProseMirror,[role="textbox"]';
    const promptArea = promptField + "," + editorSelector;
    const ignored = "[hidden],[aria-hidden=true],nav,button,form,[role=toolbar],.react-flow__handle,.vue-flow__handle,.react-flow__minimap,.vue-flow__minimap";
    const visible = (el: PageElement) => {
      const box = el.getBoundingClientRect();
      const style = body.ownerDocument.defaultView?.getComputedStyle(el);
      return box.width > 0 && box.height > 0 && style?.visibility !== "hidden" && style?.opacity !== "0" && !el.closest("[hidden],[aria-hidden=true]");
    };
    const login = 'input[type="password"],input[type="tel"],[autocomplete="one-time-code"],[role="dialog"][aria-modal="true"]';
    if (Array.from(body.querySelectorAll(login)).some(visible)) return;
    const edgeSelector = [knownEdge, ...endpoints.map(([from, to]) => "[" + from + "][" + to + "]")].join(",");
    const roots = Array.from(body.querySelectorAll(rootSelector)).filter(visible);
    const candidates = roots.filter(el => !el.parentElement?.closest(rootSelector));
    if (candidates.length > 1) return;
    // 自定义画布可能只有站点自定义的类名和属性。候选必须在同一个可见编辑区域，排除网页列表与导航。
    const customRoot = '[class*="canvas" i],[class*="viewport" i],[class*="graph-editor" i],[class*="graph-view" i],[class*="flow-editor" i],[data-board-id]';
    const customNode = '[class*="node" i],[class*="vertex" i],[class*="block" i],[style*="translate"],[data-key],[data-uuid]';
    const customEdge = '[class*="edge" i],[class*="connector" i],[class*="connection" i],svg path,svg line';
    const customRoots = candidates.length ? [] : Array.from(body.querySelectorAll(customRoot))
      .filter(area => visible(area) && !area.parentElement?.closest(customRoot) && !!area.querySelector(knownNode + "," + customNode));
    if (customRoots.length > 1) return;
    const region = candidates[0] ?? customRoots[0];
    // 站点未标注画布容器时，只接受被连线实际引用的节点。
    if (!region && !body.querySelector(edgeSelector)) return;
    const root = region ?? body;
    const gpu = root.querySelector("canvas.infinite-flow__gpu")?.closest(".infinite-flow");
    const viewport = gpu ?? root.querySelector(".react-flow__viewport,.vue-flow__transformationpane,.infinite-flow__viewport")
      ?? root.querySelector(".canvas-viewport") ?? root;
    const offset = viewport.getBoundingClientRect();
    const viewportStyle = viewport.ownerDocument.defaultView.getComputedStyle(viewport);
    // 通用规则补出的 GPU 节点也必须和平台提供的节点使用同一个画布原点。
    const read = (key: string) => Number.parseFloat(viewportStyle.getPropertyValue("--infinite-flow-" + key));
    const zoom = gpu ? read("zoom") : 0;
    const originX = offset.left + (gpu ? read("viewport-x") : 0);
    const originY = offset.top + (gpu ? read("viewport-y") : 0);
    if (gpu && (!(zoom > 0) || ![zoom, originX, originY].every(Number.isFinite))) return;
    // 视口可由零尺寸容器承载。此时从 CSS 变换取缩放，不能把屏幕像素当作画布单位。
    const matrix = /^matrix(3d)?\((.+)\)$/.exec(viewportStyle.transform);
    const values = matrix?.[2].split(",").map(Number);
    const scaleX = zoom || (viewport.offsetWidth && offset.width / viewport.offsetWidth) || Math.abs(values?.[0] ?? 0) || 1;
    const scaleY = zoom || (viewport.offsetHeight && offset.height / viewport.offsetHeight) || Math.abs(values?.[matrix?.[1] ? 5 : 3] ?? 0) || scaleX;
    const candidatesSelector = [knownNode, "[data-id]", "[data-block-id]", "[data-item-id]", "[data-uid]", customNode].join(",");
    const elements = root.querySelectorAll(candidatesSelector);
    const connectors = root.querySelectorAll(edgeSelector + "," + customEdge);
    const locatorClass = (el: PageElement) => (el.getAttribute("class") ?? "").split(/\s+/)
      .find(value => /^[a-zA-Z_][\w-]{0,63}$/.test(value) && /node|block|vertex|shape|item|edge|connect|link/i.test(value));
    const attributes = (el: PageElement) => el.getAttributeNames().filter(name => /^data-[a-z][a-z0-9_-]{0,55}$/.test(name));
    // ACT: 通用识别只看当前已挂载的内容。超限整批拒绝，避免浏览器与宿主之间交付不完整的快照。
    if (elements.length > 8000 || connectors.length > 8000) return { overflow: true } as const;
    const nodes = [];
    let omitted = 0;
    let chars = 0;
    for (const el of Array.from(elements)) {
      if (el.closest(ignored) || el.closest(edgeSelector) || el.parentElement?.closest(promptArea)
        || el.matches("input,button,textarea,select") || !visible(el)) continue;
      const known = !!candidates.length && el.matches(knownNode);
      if (!el.matches(knownNode) && el.parentElement?.closest(knownNode)) continue;
      const identity = identities.find(attr => attr !== "id" && el.getAttribute(attr)?.trim())
        ?? attributes(el).find(attr => /(?:^|-)(?:id|uuid|key|uid)$/.test(attr) && !/parent|group|test|owner|user|account|session/.test(attr))
        ?? (el.hasAttribute("id") ? "id" : undefined);
      const id = identity && el.getAttribute(identity)?.trim();
      if (!identity || !id || id.length > 512) { if (known) omitted++; continue; }
      const box = el.getBoundingClientRect();
      const style = body.ownerDocument.defaultView?.getComputedStyle(el);
      const positioned = style?.position === "absolute" || !!style?.transform && style.transform !== "none" || el.hasAttribute("data-x");
      if (!known && !positioned && !locatorClass(el)) continue;
      const parent = el.parentElement?.closest(knownNode);
      const parentId = el.getAttribute("data-parent-id") ?? el.getAttribute("data-group-id")
        ?? (parent && identities.map(attr => parent.getAttribute(attr)).find(Boolean)) ?? undefined;
      if (parentId === id) continue;
      const left = (box.left - originX) / scaleX;
      const top = (box.top - originY) / scaleY;
      const coordinate = (key: string, fallback: number) => {
        const value = el.getAttribute(key)?.trim();
        return value && Number.isFinite(Number(value)) ? Number(value) : fallback;
      };
      const belongs = (item: PageElement) => !item.closest(ignored) && visible(item) && (!known || item.closest(knownNode) === el);
      const content = (selector: string) => Array.from(el.querySelectorAll(selector)).find(belongs);
      const readText = (item?: PageElement) => (item?.value ?? item?.innerText ?? item?.textContent)?.trim();
      const editor = content(editorSelector) ?? content("[data-node-text],.node-text,.node-content");
      const editorText = readText(editor);
      const label = el.getAttribute("aria-label") ?? "";
      const type = el.getAttribute("data-node-type") ?? el.getAttribute("data-type")
        ?? /(?:flow__node-|canvas-node-|graph-node-)([\w-]+)/.exec(el.getAttribute("class") ?? "")?.[1] ?? "";
      const title = "[data-node-title],.node-title,.node-header,.infinite-canvas-node-header";
      const name = readText(content(title))
        || /^(?:.*?node|节点)[:：]\s*(.+)$/i.exec(label)?.[1];
      // 提示词里的参考缩略图不是当前节点的生成结果。
      const output = (selector: string) => Array.from(el.querySelectorAll(selector))
        .find(item => belongs(item) && !item.closest(title + ",header,.icon,.avatar,.toolbar," + promptArea));
      const medium = output("video,audio") ?? output("img:not([role=presentation])");
      const tag = medium?.tagName.toLowerCase();
      const mediaType = tag === "img" ? "image" : tag;
      const asset = medium?.currentSrc || medium?.src || medium?.querySelector("source")?.src || undefined;
      // 图片加载前的标题、进度等整块文字不能当成提示词。
      const text = editorText || (el.getAttribute("data-text") ?? "").trim() ||
        (!medium && !/image|video|audio|group/i.test(type) && !el.querySelector("button,input") ? el.innerText?.trim() ?? "" : "");
      const field = content(promptField);
      const explicit = el.getAttribute("data-prompt")?.trim();
      let prompt = explicit || readText(field);
      const promptEditor = field ?? editor;
      if (!explicit && promptEditor && (medium || /image|video|audio/i.test(type))) {
        const plain = prompt || editorText || "";
        // 只替换可见的引用标签，保留正文和换行。没有明确节点编号时交给序号规则处理。
        let offset = 0;
        let converted = "";
        for (const chip of Array.from(promptEditor.querySelectorAll("[data-node-id],[data-source-node-id]"))) {
          if (!visible(chip)) continue;
          const source = (chip.getAttribute("data-source-node-id") || chip.getAttribute("data-node-id"))?.trim();
          const caption = readText(chip);
          if (!source || !caption || source.length > 512 || /[{}\r\n]/.test(source)) continue;
          const start = plain.indexOf(caption, offset);
          if (start < 0) continue;
          converted += plain.slice(offset, start) + "{{node:" + source + "}}";
          offset = start + caption.length;
        }
        if (offset) prompt = converted + plain.slice(offset);
      }
      chars += id.length + type.length + text.length + (parentId?.length ?? 0) + (name?.length ?? 0) + (prompt?.length ?? 0) + (asset?.length ?? 0);
      if (nodes.length >= 2000 || chars > 8 * 1024 * 1024) return { overflow: true } as const;
      nodes.push({
        id, parentId, identity, known, positioned, className: locatorClass(el), type, name, text, prompt, asset, mediaType,
        x: coordinate("data-x", left), y: coordinate("data-y", top), left, top,
        width: box.width / scaleX, height: box.height / scaleY,
      });
    }
    if (!nodes.length) return;
    const edges = [];
    let skipped = 0;
    for (const el of Array.from(connectors)) {
      if (el.closest(ignored) || el.parentElement?.closest(knownEdge) || el.closest(knownNode)) continue;
      let pair: readonly [string, string] | undefined = endpoints.find(([from, to]) => el.hasAttribute(from) && el.hasAttribute(to));
      const builtIn = !!pair || el.matches(knownEdge);
      if (!pair) {
        const names = attributes(el);
        const from = names.find(attr => /(?:^|-)(source|from|start|src)(?:-|$)/.test(attr) && !/port|handle/.test(attr));
        const to = names.find(attr => /(?:^|-)(target|to|end|dest|dst)(?:-|$)/.test(attr) && !/port|handle/.test(attr));
        if (from && to && from !== to) pair = [from, to];
      }
      const label = /^Edge from (\S+) to (\S+)/i.exec(el.getAttribute("aria-label") ?? "");
      const source = pair ? el.getAttribute(pair[0])?.trim() : label?.[1];
      const target = pair ? el.getAttribute(pair[1])?.trim() : label?.[2];
      if (!source || !target || source === target || source.length > 512 || target.length > 512) {
        if (builtIn || pair) skipped++;
        continue;
      }
      edges.push({ source, target, known: builtIn && !!candidates.length, className: locatorClass(el), pair: pair ?? ["aria-label", "aria-label"] as const });
    }
    if (!region) {
      const ids = new Set(nodes.map(node => node.id));
      const matched = edges.filter(edge => ids.has(edge.source) && ids.has(edge.target));
      if (!matched.length) return;
      const endpoints = new Set(matched.flatMap(edge => [edge.source, edge.target]));
      return { nodes: nodes.filter(node => endpoints.has(node.id)), edges: matched, omitted, skipped, overflow: false } as const;
    }
    return { nodes, edges, omitted, skipped, overflow: false } as const;
  }, identities, endpoints);
}

function invalidRule() {
  return Object.assign(new Error("AI 未能识别当前画布的节点和连线，请检查画布是否加载完整。"), { status: 422 });
}

export async function detectGraph(page: Page, { saved, suggest, preferSaved = true, hasPreview }: GraphOptions): Promise<GraphResult | undefined> {
  const data = await readStructure(page);
  if (!data) return;
  if (data.overflow) throw Object.assign(new Error("当前画布超过通用识别上限，请拆分后再试。"), { status: 413 });
  const summary: GraphSummary = { nodes: [], edges: [] };
  const nodeGroups: LocatorGroup[] = [];
  const edgeGroups: LocatorGroup[] = [];
  const items: { node: SourceNode; index: number; known: boolean }[] = [];
  const connected = new Set(data.edges.flatMap(({ source, target }) => [source, target]));
  let omitted = data.omitted;
  for (const entry of data.nodes) {
    const { id, parentId, x, y, width, height, name, identity, known, text, prompt } = entry;
    const nodeKind = kind(entry.type) ?? kind(entry.mediaType) ?? (text ? "text" : undefined);
    if (!nodeKind) { omitted++; continue; }
    const asset = entry.mediaType === nodeKind ? entry.asset : undefined;
    const locator = makeLocator(entry.className, identity);
    let group = summary.nodes.find(group => group.known === known && group.kind === nodeKind && nodeGroups[group.index]?.locator.selector === locator.selector);
    if (!group) {
      group = {
        index: summary.nodes.length, count: 0, known, selected: known, identity: identities.find(key => key === identity) ?? "custom",
        positioned: 0, media: 0, text: 0, connected: 0, kind: nodeKind,
      };
      summary.nodes.push(group);
      nodeGroups.push({ locator, expected: [] });
    }
    nodeGroups[group.index]!.expected.push([id]);
    group.count++;
    if (entry.positioned) group.positioned++;
    if (connected.has(id)) group.connected++;
    if (asset) group.media++;
    if (text || prompt) group.text++;
    const node: SourceNode = { id, parentId, kind: nodeKind, x, y, width, height, name, asset };
    if (nodeKind === "text") node.text = text;
    if (nodeKind !== "group") node.prompt = prompt || (nodeKind !== "text" ? text : undefined);
    items.push({ node, index: group.index, known });
  }
  if (!items.length) return;
  const ids = new Set(items.map(item => item.node.id));
  for (const { source, target, pair, known, className } of data.edges) {
    const locator = makeLocator(className, ...pair);
    let group = summary.edges.find(group => group.known === known && edgeGroups[group.index]?.locator.selector === locator.selector);
    if (!group) {
      const keys = endpoints.find(([from, to]) => pair[0] === from && pair[1] === to);
      const fallback = pair[0] === "aria-label" ? "aria-label" : "custom";
      group = { index: summary.edges.length, count: 0, connected: 0, known, selected: known, source: keys?.[0] ?? fallback, target: keys?.[1] ?? fallback };
      summary.edges.push(group);
      edgeGroups.push({ locator, expected: [] });
    }
    edgeGroups[group.index]!.expected.push([source, target]);
    group.count++;
    if (ids.has(source) && ids.has(target)) group.connected++;
  }

  const rects = new Map(data.nodes.map(item => [item.id, item]));
  const edgeCount = data.skipped + data.edges.length;
  async function build(rule: QuerySelection): Promise<SourceCanvas | undefined> {
    const chosen = items.filter(item => rule.nodes.has(item.index));
    if (!chosen.length) return;
    const graph = await runQueries(page, [
      ...nodeGroups.filter((_, index) => rule.nodes.has(index)),
      ...edgeGroups.filter((_, index) => rule.edges.has(index)),
    ]);
    const byId = new Map(chosen.map(({ node }) => [node.id, node]));
    if (byId.size !== chosen.length || graph.ids.length !== byId.size || graph.ids.some(id => !byId.has(id))) {
      throw Object.assign(new Error("画布中存在缺失或重复的节点编号，无法确认连接关系。"), { status: 422 });
    }
    const nodes = graph.ids.map(id => ({ ...byId.get(id)! }));
    for (const node of nodes) {
      const parent = node.parentId && byId.get(node.parentId);
      if (parent && parent.kind === "group") {
        // data-x/y 可能已经是组内坐标。只用同一帧中的两个绝对位置求差，避免重复扣除父组偏移。
        const box = rects.get(node.id)!;
        const group = rects.get(parent.id)!;
        node.x = box.left - group.left;
        node.y = box.top - group.top;
      }
    }
    const edges = graph.edges.filter(edge => byId.has(edge.source) && byId.has(edge.target));
    if (!edges.length && !nodes.some(node => node.asset || node.text || node.prompt)) return;
    const skipped = edgeCount - edges.length;
    const warnings = ["仅检测当前页面已加载的节点、连线和素材，未显示的内容和历史版本可能缺失。"];
    const missing = omitted + items.length - chosen.length;
    if (missing) warnings.push(`${missing} 个候选节点未能识别，已跳过。`);
    if (skipped) warnings.push(`${skipped} 条连线无法确认端点，已跳过。`);
    return { nodes, edges, warnings };
  }

  const queries = platformQueries(summary, nodeGroups, edgeGroups);
  const cached = queries.restore(saved);
  const selection = cached.hit ? cached.selection : queries.restore().selection;
  if (cached.hit && preferSaved) {
    try {
      const canvas = await build(selection);
      const missingEdges = summary.edges.some(group => group.connected && !selection.edges.has(group.index)
        && !saved?.edges.some(item => item.exclude && item.selector === edgeGroups[group.index]?.locator.selector));
      if (canvas && (canvas.edges.length || !missingEdges)) return { canvas, reused: true };
    } catch (error) {
      // 导航变化、权限和容量限制须直接提示，只有规则不匹配才切回常规定位器。
      if (!(error instanceof Error && "status" in error && error.status === 422)) throw error;
    }
  }
  if (suggest) {
    if (nodeGroups.length > 64 || edgeGroups.length > 64) {
      throw Object.assign(new Error("画布元素类型超过 AI 检测上限，请缩小范围后再试。"), { status: 413 });
    }
    for (const group of summary.nodes) group.selected = selection.nodes.has(group.index);
    for (const group of summary.edges) group.selected = selection.edges.has(group.index);
    const result = parseQueries(await suggest(summary), summary);
    if (!result.nodes.size) {
      // 仅查阅时优先使用同一页的预览，避免页面变化替换已核对的节点和素材。
      return { reply: result.reply, view: result.view, canvas: result.view && !hasPreview ? await build(selection) : undefined };
    }
    const canvas = await build(result);
    if (!canvas || (result.edges.size && !canvas.edges.length)) throw invalidRule();
    return { canvas, rule: queries.serialize(result), reply: result.reply, view: result.view };
  }

  return { canvas: await build(queries.restore().selection) };
}
