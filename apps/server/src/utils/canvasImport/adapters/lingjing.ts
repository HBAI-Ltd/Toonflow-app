import { generationPrompt } from "../generationPrompt";
import { edges, kind, list, num, record, str } from "../parse";
import type { Adapter, SourceNode } from "../types";

const adapter: Adapter = {
  mediaDomains: ["jdcloud.com", "360buyimg.com"],
  accept(url) {
    return url.origin === "https://lingjing.jdcloud.com" && /^\/joycreator\/canvas\/\d+$/.test(url.pathname);
  },
  read({ current, responses }) {
    const id = current.searchParams.get("id");
    if (current.origin !== "https://lingjing.jdcloud.com" || current.pathname !== "/studio/flow" || !id || !/^\d+$/.test(id)) return;
    for (const { url, body } of responses.toReversed()) {
      if (!adapter.accept(url) || url.pathname !== `/joycreator/canvas/${id}`) continue;
      const project = record(record(record(body).result).result);
      const config = record(project.config);
      if (str(project.id) !== id || !Array.isArray(config.nodes)) continue;

      const nodes: SourceNode[] = [];
      const warnings: string[] = [];
      const inputOrder = new Map<string, Map<string, number>>();
      for (const item of config.nodes) {
        const node = record(item);
        const type = kind(node.type);
        if (!type) continue;
        const data = record(node.data);
        // 连线数组按创建时间排列，用户调整参考顺序后，提示词编号以目标节点 inputs 的 index 为准。
        const order = new Map<string, number>();
        for (const input of list(data.inputs).map(record)) {
          const index = num(input.index);
          const edgeId = str(input.edgeId);
          if (edgeId && Number.isSafeInteger(index) && index > 0) order.set(edgeId, index);
        }
        if (order.size) inputOrder.set(str(node.id), order);
        const position = record(node.position);
        const style = record(node.style);
        const media = record(data.media);
        const resources = record(media.resources);
        const variants = list(media.variantRefs).map(str);
        const selected = variants[num(media.selectedIndex)];
        // 只读取当前节点引用的原文件，资源表中的封面和其他节点的素材不属于该节点的历史。
        const refs = new Set([selected, str(media.primaryRef), ...variants]);
        const [asset, ...history] = [...refs].filter(Boolean).map(ref => record(resources[ref]))
          .filter(resource => !resource.kind || kind(resource.kind) === type)
          .map(resource => str(resource.url)).filter(url => url.startsWith("https://"));
        nodes.push({
          id: str(node.id), kind: type, parentId: str(node.parentNode),
          x: num(position.x), y: num(position.y),
          width: num(style.width ?? data.width), height: num(style.height ?? data.height),
          name: str(data.label), text: type === "text" ? str(data.text) : undefined,
          prompt: generationPrompt(data.prompt, record(data.params).prompt, record(data.generation).prompt, type !== "text" && data.text),
          asset, history,
        });
      }
      const skipped = config.nodes.length - nodes.length;
      if (skipped) warnings.push(`京东灵境有 ${skipped} 个节点类型暂不支持，已跳过。`);
      const incoming = Map.groupBy(list(config.edges).map(record), edge => str(edge.target));
      for (const [target, connections] of incoming) {
        const order = inputOrder.get(target);
        if (!order) continue;
        const rank = (edge: Record<string, unknown>) => order.get(str(edge.id)) ?? Infinity;
        connections.sort((a, b) => rank(a) - rank(b));
      }
      return { nodes, edges: edges([...incoming.values()].flat()), warnings };
    }
  },
};

export default adapter;
