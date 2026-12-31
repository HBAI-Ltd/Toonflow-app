import { generationPrompt } from "../generationPrompt";
import { edges, kind, list, num, record, str } from "../parse";
import type { Adapter, SourceNode } from "../types";

const sharePath = "/api/web/v1/agent/get_thread_share";
const assetPath = "/api/biz/v1/asset/query";

const adapter: Adapter = {
  mediaDomains: ["xiaoyunque.com", "byteimg.com", "jianying.com", "douyinvod.com"],
  accept(url) {
    return url.origin === "https://www.xiaoyunque.com" && [sharePath, assetPath].includes(url.pathname);
  },
  read({ current, responses }) {
    const share = responses.findLast(({ url, body }) => url.pathname === sharePath
      && str(record(record(body).data).project_id) === current.searchParams.get("projectId"));
    if (!share) throw Object.assign(new Error("无法核对小云雀画布及复制权限，请等待加载完成后再检测。"), { status: 409 });
    const data = record(record(share.body).data);
    if (data.allow_clone === false) throw Object.assign(new Error("小云雀分享者未允许克隆此画布"), { status: 403 });
    const canvas = record(record(data.canvas).content);
    const assets = new Map<string, Record<string, unknown>>();
    for (const response of responses) {
      if (response.url.pathname !== assetPath) continue;
      for (const item of list(record(record(response.body).data).Assets)) {
        const asset = record(item);
        if (asset.PippitAssetID) assets.set(str(asset.PippitAssetID), asset);
      }
    }
    const nodes: SourceNode[] = [];
    const warnings: string[] = [];
    // 节点自身是文本资产，内容中的 pippitAssetId 才指向实际的图像或视频。
    for (const item of Object.values(record(canvas.nodes))) {
      const node = record(item);
      const id = str(node.id);
      const type = kind(node.type);
      if (!type) {
        warnings.push("已跳过小云雀中无法识别的节点");
        continue;
      }
      const info = record(record(record(assets.get(id)?.TextInfo).content).content);
      const media = assets.get(str(info.pippitAssetId)) ?? assets.get(str(info.assetId));
      const image = record(media?.Image);
      const video = record(media?.Video);
      const audio = record(media?.Audio);
      const url = type === "video" ? video.download_url || video.preview_url
        : type === "audio" ? audio.download_url || audio.preview_url : image.url || image.download_url || image.dowmload_url;
      nodes.push({
        id, kind: type, x: num(node.x), y: num(node.y), width: num(node.w), height: num(node.h), parentId: str(node.parentId),
        name: str(record(node.data).name || info.title || info.name), text: type === "text" ? str(info.text || info.content) : undefined,
        prompt: generationPrompt(record(info.generation).prompt, info.prompt, record(info.params).prompt,
          record(node.data).prompt, type !== "text" && info.text, type !== "text" && info.content), asset: str(url),
      });
    }
    return { nodes, edges: edges(Object.values(record(canvas.edges))), warnings };
  },
};

export default adapter;
