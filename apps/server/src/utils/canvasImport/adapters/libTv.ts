import { generationPrompt } from "../generationPrompt";
import { edges, kind, list, num, record, str } from "../parse";
import type { Adapter, SourceNode } from "../types";

const adapter: Adapter = {
  mediaDomains: ["liblib.art", "liblib.tv", "libtv.com"],
  accept(url) {
    return url.origin === "https://api.liblib.tv"
      && (url.pathname === "/api/canvas/project/detail" || url.pathname === "/api/canvas/project/detail-by-space");
  },
  read({ current, responses }) {
    const projectId = current.searchParams.get("projectId");
    for (const { url, body } of responses.toReversed()) {
      if (!adapter.accept(url)) continue;
      const bySpace = url.pathname === "/api/canvas/project/detail-by-space";
      const data = record(record(body).data);
      const project = bySpace ? record(data.projectDetail) : data;
      if (str(record(project.projectMeta).uuid) !== projectId || !Array.isArray(project.nodeList)) continue;

      const nodes: SourceNode[] = [];
      const warnings: string[] = [];
      for (const item of project.nodeList) {
        const node = record(item);
        const content = record(node.data);
        const params = record(content.params);
        const type = kind(content.type);
        if (!type) continue;
        const position = record(node.position);
        const measured = record(node.measured);
        const originals = list(record(content._resourceMeta).items).map(record)
          .filter(resource => kind(resource.kind) === type)
          .map(resource => resource.sourceUrl);
        const [asset, ...history] = [...list(content.url), ...originals].map(str).filter(url => url.startsWith("https://"));
        nodes.push({
          id: str(node.nodeKey), kind: type, parentId: str(node.parentKey),
          x: num(position.positionX), y: num(position.positionY),
          width: num(measured.width), height: num(measured.height),
          name: str(node.name) || str(content.name),
          text: type === "text" ? str(content.text) || str(content.content) : undefined,
          prompt: generationPrompt(params.prompt, content.prompt, record(content.generation).prompt,
            type !== "text" && content.text, type !== "text" && content.content),
          asset, history,
        });
      }
      const skipped = project.nodeList.length - nodes.length;
      if (skipped) warnings.push(`LibTV 有 ${skipped} 个节点类型暂不支持，已跳过。`);
      return { nodes, edges: edges(project.connectionList), warnings };
    }
  },
};

export default adapter;
