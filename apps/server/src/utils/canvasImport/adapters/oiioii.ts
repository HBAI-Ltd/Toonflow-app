import type { Page } from "@toonflow/tool-browser/host";
import { flowEdges, num, record } from "../parse";
import type { Adapter, CanvasResponse, ProjectCanvas, SourceNode } from "../types";

function incomplete(): never {
  throw Object.assign(new Error("OiiOii 项目和画布节点尚未同步，请等待保存后刷新画布再检测。"), { status: 409 });
}

async function readPrompts(page: Page) {
  const entries = await page.$$eval(".react-flow__node-canvas-node[data-id]", elements => {
    if (!elements.length) return [];
    const doc = elements[0].ownerDocument;
    const selected = doc.querySelectorAll(".react-flow__node.selected");
    // 仅选中的节点使用外挂编辑器。聊天框使用另一种 slate-area-editable，不能作为提示词。
    const editors = [...doc.querySelectorAll('[contenteditable=true][data-slate-editor=true][class*="slate-editable"]')]
      .filter(field => field.getClientRects().length && !field.closest("aside,footer,[hidden],[aria-hidden=true]"));
    const editor = selected.length === 1 && editors.length === 1 ? editors[0] : undefined;
    const items = [];
    let chars = 0;
    for (const el of elements) {
      let prompt = el.querySelector(".hogi-group-storyboard-prompt-card-body")?.textContent?.trim();
      if (editor && el === selected[0]) {
        const lines = [...editor.children].map(block =>
          [...block.querySelectorAll("[data-slate-string]")].map(span => span.textContent).join(""));
        prompt = lines.join("\n").trim() || prompt;
      }
      const id = el.getAttribute("data-id") ?? "";
      chars += id.length + (prompt?.length ?? 0);
      if (items.length >= 2000 || chars > 8 * 1024 * 1024) return;
      items.push({ id, prompt });
    }
    return items;
  });
  if (!entries) throw Object.assign(new Error("OiiOii 画布内容过多，请拆分后导入。"), { status: 413 });
  const prompts = new Map(entries.map(item => [item.id, item.prompt]));
  if (prompts.size !== entries.length) incomplete();
  return prompts;
}

export async function readOiioii(current: URL, responses: CanvasResponse[], page: Page): Promise<ProjectCanvas | undefined> {
  const id = /^\/(?:zh\/|en\/)?space\/([\w-]+)\/?$/.exec(current.pathname)?.[1];
  if (!id || current.origin !== "https://www.oiioii.tv") return;
  const response = responses.findLast(({ url }) => adapter.accept(url) && url.pathname === "/canvas_layout_v2/" + id);
  const layout = record(response?.body);
  const summary = record(layout.summary);
  if (summary.workspaceId !== id || !Array.isArray(layout.items)) return;
  if (summary.state === "empty" && summary.nodeCount === 0 && !layout.items.length && layout.nextCursor == null) {
    if (await page.$$eval(".react-flow__node", elements => elements.length)) incomplete();
    return { nodes: [], edges: [], confirmedEmpty: true, warnings: ["OiiOii 已确认源画布为空，导入后将创建空画布。"] };
  }
  // 非空画布即使节点都已返回也有 nextCursor。核对节点总数和唯一编号，不拼接不同时间的快照。
  if (summary.state !== "ready" || !layout.items.length || summary.nodeCount !== layout.items.length) incomplete();
  const workspace = responses.findLast(({ url, body }) => adapter.accept(url) && url.pathname === "/workspace/get_workspace"
    && record(record(body).data).workspaceId === id);
  const result = record(workspace?.body);
  const data = record(result.data);
  const document = record(data.workspaceDocument);
  // 只有自己的项目用工作区数据补节点。其他页面仍走原有的可见元素检测。
  if (data.isSelfWorkspace !== true) return;
  if (result.code !== "SUCCESS" || document.workspaceId !== id || !Array.isArray(document.assetList)) incomplete();

  const assets = new Map(document.assetList.map(record).map(item => [item.assetId, item]));
  if (assets.size !== document.assetList.length) incomplete();
  const prompts = await readPrompts(page);
  const nodes: SourceNode[] = [];
  const warnings: string[] = [];
  const ids = new Set<string>();
  let unseen = 0;
  for (const entry of layout.items) {
    const item = record(entry);
    if (item.type !== "canvas-node" || item.parentContainerId != null) continue;
    if (typeof item.assetId !== "string" || !item.assetId || ids.has(item.assetId)) incomplete();
    ids.add(item.assetId);
    const asset = assets.get(item.assetId);
    if (!asset) incomplete();
    const kind = asset.type;
    if (kind !== "image" && kind !== "video" && kind !== "audio") continue;
    const nodeId = "node-" + item.assetId;
    const prompt = prompts.get(nodeId);
    if (!prompts.has(nodeId)) unseen++;
    nodes.push({
      id: nodeId, kind, x: num(item.x), y: num(item.y), width: num(item.width), height: num(item.height),
      prompt, generator: asset.status === "empty" || prompt ? true : undefined,
    });
  }
  if (!nodes.length) return;
  if (unseen) warnings.push(`OiiOii 有 ${unseen} 个节点尚未显示，无法核对提示词和素材。`);
  if (layout.items.length > nodes.length) warnings.push("部分 OiiOii 节点仅能通过页面检测读取，请核对预览。");
  return { nodes, edges: await flowEdges(page, warnings), warnings };
}

const adapter: Adapter = {
  accept(url) {
    return url.origin === "https://api.oiioii.tv"
      && (url.pathname === "/workspace/get_workspace" || /^\/canvas_layout_v2\/[\w-]+$/.test(url.pathname));
  },
  read({ current, responses, page }) {
    return readOiioii(current, responses, page);
  },
};

export default adapter;
