import { generationPrompt } from "../generationPrompt";
import { edges, kind, list, num, record, str } from "../parse";
import type { Adapter, SourceNode } from "../types";

const adapter: Adapter = {
  mediaDomains: ["tapnow.plus", "tapnow.ai"],
  accept(url) {
    return url.origin === "https://api.tapnow.plus" && /^\/api\/canvas\/v2\/canvases\/[\w-]+\/(overview|nodes\/details)$/.test(url.pathname);
  },
  read({ current, responses }) {
    const shareId = current.pathname.split("/").filter(Boolean).at(-1)!;
    const project = current.pathname.startsWith("/p/");
    const overview = responses.findLast(r => r.url.pathname.endsWith("/overview"));
    const canvas = record(record(record(overview?.body).data).canvas);
    const matches = project ? [canvas.id, canvas.parent_id].includes(shareId)
      : [canvas.id, canvas.share_id, canvas.source_ref_id, canvas.short_id].includes(shareId);
    if (!matches && project) {
      throw Object.assign(new Error("无法核对 TapNow 项目，请打开目标画布并等待加载完成。"), { status: 409 });
    }
    const access = record(canvas.capabilities);
    if (access.can_copy === false || access.can_download === false || access.can_clone === false) {
      throw Object.assign(new Error("此 TapNow 画布未授权复制或下载"), { status: 403 });
    }
    // 公开短链只渲染当前画布，交给通用检测。编辑器返回的项目必须能与当前页面对应。
    if (!matches && !overview) return;
    if (!matches || !overview || !canvas.id || overview.url.pathname.split("/").at(-2) !== canvas.id) {
      throw Object.assign(new Error("无法核对 TapNow 画布，请等待加载完成后再检测。"), { status: 409 });
    }
    const details = new Map<string, Record<string, unknown>>();
    const prefix = overview.url.pathname.slice(0, -"/overview".length);
    for (const response of responses) {
      if (response.url.pathname !== prefix + "/nodes/details") continue;
      for (const item of list(record(record(response.body).data).nodes)) {
        const node = record(item);
        details.set(str(node.id), node);
      }
    }
    const nodes: SourceNode[] = [];
    const warnings: string[] = [];
    for (const item of list(canvas.nodes)) {
      const summary = record(item);
      const id = str(summary.id);
      const node = details.get(id) ?? summary;
      const data = record(node.data);
      const type = kind(node.type ?? summary.type);
      if (!type) {
        warnings.push("已跳过 TapNow 中无法识别的节点");
        continue;
      }
      // 详情可能只返回节点内容，位置、尺寸和所属分组仍在概要里。
      const position = record(node.position);
      const origin = record(summary.position);
      const size = record(node.measured ?? node.dimensions);
      const bounds = record(summary.measured ?? summary.dimensions);
      const path = str(data.src || record(data.__metadata).url);
      nodes.push({
        id, kind: type, x: num(position.x ?? origin.x), y: num(position.y ?? origin.y),
        width: num(size.width ?? bounds.width), height: num(size.height ?? bounds.height),
        name: str(data.title), parentId: str(node.parent_id === undefined ? summary.parent_id : node.parent_id),
        text: type === "text" ? str(data.text || data.content) : undefined,
        prompt: access.can_view_prompts === false ? undefined : generationPrompt(data.prompt, record(data.params).prompt,
          record(summary.data).prompt, type !== "text" && data.text, type !== "text" && data.content),
        asset: path.startsWith("/") && !path.startsWith("//") ? current.origin + path : path,
      });
    }
    return { nodes, edges: edges(canvas.connections), warnings, hidePrompts: access.can_view_prompts === false };
  },
};

export default adapter;
