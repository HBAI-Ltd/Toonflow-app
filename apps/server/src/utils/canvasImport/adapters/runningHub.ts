import { generationPrompt } from "../generationPrompt";
import { edges, kind, list, num, record, str } from "../parse";
import type { Adapter, SourceNode } from "../types";

const adapter: Adapter = {
  mediaDomains: ["runninghub.cn", "rh-canvas-files.xiaoyaoyou.com", "runninghub.ai"],
  accept(url) {
    return url.origin === "https://www.runninghub.cn" && url.pathname === "/canvas/share/resolve";
  },
  read({ responses }) {
    for (const { url, body } of responses.toReversed()) {
      if (!adapter.accept(url)) continue;
      const data = record(record(body).data);
      const canvas = record(data.canvasContent);
      if (!str(data.canvasId) || !Array.isArray(canvas.nodes)) continue;

      const nodes: SourceNode[] = [];
      const warnings: string[] = [];
      for (const item of canvas.nodes) {
        const node = record(item);
        const type = kind(node.type);
        if (!type) continue;
        const content = record(node.data);
        const position = record(node.position);
        const style = record(node.style);
        const output = list(content.output);
        // 每个输出只取一个文件，不能把参考素材或同一次输出的备用地址算作历史版本。
        const files = output.length ? output.map(record).filter(result => result.success !== false)
          .map(result => str(result.url).startsWith("https://") ? result.url : result.originalUrl)
          : list(content.sourceObjects);
        const [asset, ...history] = files.map(str).filter(url => url.startsWith("https://"));
        nodes.push({
          id: str(node.id), kind: type, parentId: str(content.groupId),
          x: num(position.x), y: num(position.y),
          width: num(style.width ?? content.width), height: num(style.height ?? content.height),
          name: str(content.title) || str(content.label), text: type === "text" ? str(content.text) : undefined,
          prompt: generationPrompt(record(content.params).prompt, content.prompt, type !== "text" && content.text), asset, history,
        });
      }
      const skipped = canvas.nodes.length - nodes.length;
      if (skipped) warnings.push(`RunningHub 有 ${skipped} 个节点类型暂不支持，已跳过。`);
      return { nodes, edges: edges(canvas.edges), warnings };
    }
  },
};

export default adapter;
