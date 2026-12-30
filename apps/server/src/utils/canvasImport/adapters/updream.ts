import { generationPrompt } from "../generationPrompt";
import { num, record, str } from "../parse";
import type { Adapter, CanvasResponse, ProjectCanvas, SourceNode } from "../types";

function onUpdream(url: URL) {
  return url.origin === "https://www.updream.cn" && !url.username && !url.password;
}

export function readUpdream(current: URL, responses: CanvasResponse[]): ProjectCanvas | undefined {
  const projects = current.searchParams.getAll("project");
  const id = projects[0];
  if (!onUpdream(current) || !/^\/canvas\/?$/.test(current.pathname) || projects.length !== 1 || !/^\d+$/.test(id)) return;

  // project_id 可能超出 JS 安全整数范围。用地址中的原始十进制编号逐字匹配两份响应，禁止从响应数字反推请求地址。
  const path = "/api/canvas-nodes/project/" + id;
  function rows(field: "nodes" | "connections") {
    const pathname = field === "nodes" ? path : path + "/connections";
    const response = responses.findLast(({ url }) => onUpdream(url) && url.pathname === pathname);
    const data = record(response?.body);
    const items = data[field];
    if (!Array.isArray(items) || items.length !== data.total) {
      throw Object.assign(new Error("updream 节点或连线尚未加载完整，请刷新目标画布后重新检测。"), { status: 409 });
    }
    return items.map(record).filter(item => {
      const matches = typeof item.project_id === "number" ? item.project_id === Number(id) : item.project_id === id;
      if (!matches || typeof item.is_deleted !== "boolean") {
        throw Object.assign(new Error("无法核对 updream 数据所属项目或删除状态，请重新打开画布。"), { status: 409 });
      }
      return !item.is_deleted;
    });
  }

  const nodes: SourceNode[] = [];
  const warnings: string[] = [];
  let unsupported = 0;
  let withHistory = 0;
  for (const node of rows("nodes")) {
    const kind = node.node_type;
    if (kind !== "image" && kind !== "video" && kind !== "audio" && kind !== "text") {
      unsupported++;
      continue;
    }
    // 视频封面不是视频输出。未生成的节点仍保留位置、提示词和连线。
    const asset = kind === "image" ? node.cover_url : kind === "video" ? node.video_url : kind === "audio" ? node.audio_url : undefined;
    const prompt = generationPrompt(node.prompt, record(node.params).prompt, kind !== "text" && node.text_content);
    nodes.push({
      id: str(node.id), kind, x: num(node.x), y: num(node.y), width: num(node.width), height: num(node.height),
      name: str(node.name), prompt, text: kind === "text" ? str(node.text_content) : undefined, asset: str(asset) || undefined,
      generator: kind !== "text" && !asset && prompt ? true : undefined,
    });
    if (num(node.generation_history_count) > 0) withHistory++;
  }
  if (unsupported) warnings.push("updream 有 " + unsupported + " 个节点类型暂不支持，已跳过。");
  if (withHistory) warnings.push("updream 有 " + withHistory + " 个节点包含生成历史，仅导入当前结果。");
  const edges = rows("connections").map(item => ({ source: str(item.from_node_id), target: str(item.to_node_id) }));
  return { nodes, edges, warnings };
}

const adapter: Adapter = {
  mediaDomains: ["i0.hdslb.com", "jssz-boss.biliapi.net"],
  accept(url) {
    return onUpdream(url) && /^\/api\/canvas-nodes\/project\/\d+(?:\/connections)?$/.test(url.pathname);
  },
  read({ current, responses }) {
    return readUpdream(current, responses);
  },
};

export default adapter;
