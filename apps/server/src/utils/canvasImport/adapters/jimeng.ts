import { generationPrompt } from "../generationPrompt";
import { flowPosition, list, num, record, str } from "../parse";
import type { Adapter, SourceNode } from "../types";

const adapter: Adapter = {
  mediaDomains: ["byteimg.com", "jianying.com", "douyinvod.com"],
  accept(url) {
    return url.origin === "https://jimeng.jianying.com" && url.pathname === "/octo_api/v1/resource/batch_get";
  },
  async read({ page, responses }) {
    if (!responses.length) return;
    // GPU 分片里的 translate 只是裁剪留白。要在同一帧读取节点外框和画布视口，逆变换到画布坐标。
    const layout = await page.$$eval(".infinite-flow__node[data-node-id]", elements => {
      const root = elements[0]?.closest(".infinite-flow");
      const style = root?.ownerDocument.defaultView?.getComputedStyle(root);
      const offset = root?.getBoundingClientRect();
      const read = (key: string) => Number.parseFloat(style?.getPropertyValue("--infinite-flow-" + key) ?? "");
      const zoom = read("zoom");
      const left = read("viewport-x");
      const top = read("viewport-y");
      return elements.map(element => {
        const label = element.getAttribute("aria-label") ?? "";
        const box = element.getBoundingClientRect();
        const gpu = !!element.closest("canvas.infinite-flow__gpu,[data-infinite-flow-clip]");
        const projected = gpu && element.closest(".infinite-flow") === root && offset && zoom > 0
          && [zoom, left, top].every(Number.isFinite) && box.width > 0 && box.height > 0;
        return {
          id: element.getAttribute("data-node-id") ?? "", name: label.replace(/^.*?node:\s*/i, ""), type: label.split(" ")[0],
          gpu, transform: element.style.transform, width: element.style.width, height: element.style.height,
          position: projected ? { x: (box.left - offset.left - left) / zoom, y: (box.top - offset.top - top) / zoom } : undefined,
        };
      });
    });
    if (!layout.length) return;
    if (layout.some(entry => entry.gpu && !entry.position)) {
      throw Object.assign(new Error("即梦画布位置尚未加载完整，请等待画布显示后重新检测。"), { status: 409 });
    }
    const resources = new Map<string, Record<string, unknown>>();
    const urls = new Map<string, string>();
    const links = new Map<string, string>();
    for (const response of responses) {
      const data = record(record(response.body).data);
      for (const item of list(data.resources)) {
        const resource = record(item);
        if (resource.resource_id) resources.set(str(resource.resource_id), resource);
        for (const entry of list(resource.reference_sources)) {
          const reference = record(entry);
          if (reference.node_id && reference.resource_id) links.set(str(reference.node_id), str(reference.resource_id));
        }
      }
      for (const [id, item] of Object.entries({ ...record(data.image_urls), ...record(data.media_urls) })) {
        const value = record(item);
        urls.set(id, str(value.download_url || value.url));
      }
    }
    const nodes: SourceNode[] = [];
    const edges: { source: string; target: string }[] = [];
    const warnings: string[] = [];
    const assigned = new Set(links.values());
    const mediaType = (resource: Record<string, unknown>) => resource.video ? "video" : resource.image ? "image" : resource.audio ? "audio" : undefined;
    for (const entry of layout) {
      const type = /图片|image/i.test(entry.type) ? "image" : /视频|video/i.test(entry.type) ? "video" : /音频|audio/i.test(entry.type) ? "audio" : undefined;
      let resource = resources.get(links.get(entry.id) ?? "");
      // 生成结果自身没有上游 reference 指向它。只有该类型唯一未匹配时才可确定对应关系。
      if (!resource && type) {
        const remaining = [...resources].filter(([id, value]) => !assigned.has(id) && mediaType(value) === type);
        if (remaining.length === 1 && layout.filter(n => n.type === entry.type && !links.has(n.id)).length === 1) {
          resource = remaining[0][1];
        }
      }
      const kind = resource && mediaType(resource);
      if (!kind || !resource) {
        warnings.push("即梦有节点缺少可核对的素材引用，已跳过。");
        continue;
      }
      const media = record(resource[kind]);
      nodes.push({
        id: entry.id, ...(entry.position ?? flowPosition(entry.transform)), kind, name: entry.name,
        width: num(entry.width), height: num(entry.height),
        prompt: generationPrompt(record(media.gen).prompt, media.prompt, record(resource.gen).prompt, resource.prompt),
        asset: urls.get(str(media.uri || media.vid)),
      });
      for (const ref of list(resource.reference_sources)) edges.push({ source: str(record(ref).node_id), target: entry.id });
    }
    return { nodes, edges, warnings };
  },
};

export default adapter;
