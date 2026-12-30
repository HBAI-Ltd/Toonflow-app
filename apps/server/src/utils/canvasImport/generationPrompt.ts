import { record, str } from "./parse";
import type { SourceCanvas, SourceNode } from "./types";

// 只取编辑器正文及引用，不复制源站的 HTML、缩略图或附加参数。
function promptText(value: unknown, depth = 0): string {
  if (depth > 16) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value.map((part, index) => {
      const block = part && typeof part === "object" && ["paragraph", "heading"].includes(part.type);
      return (index && block ? "\n" : "") + promptText(part, depth + 1);
    }).join("");
  }
  if (!value || typeof value !== "object") return "";
  const part = record(value);
  if (part.type === "hardBreak") return "\n";
  if (part.type === "mention" || part.type === "reference") {
    const attrs = record(part.attrs);
    const label = str(attrs.label || part.label || part.text);
    const id = str(attrs.nodeId ?? part.nodeId ?? attrs.node_id ?? part.node_id ?? (!label ? attrs.id ?? part.id : undefined)).trim();
    if (id && id.length <= 512 && !/[{}\r\n]/.test(id)) return `{{node:${id}}}`;
    return label && !label.startsWith("@") && !label.startsWith("{{") ? "@" + label : label;
  }
  return promptText(part.text ?? part.content ?? part.children, depth + 1);
}

export function generationPrompt(...values: unknown[]) {
  for (const value of values) {
    const text = promptText(value);
    if (text.trim()) return text;
  }
}

const categories = new Map<string, SourceNode["kind"]>([
  ["image", "image"], ["图片", "image"], ["图", "image"], ["video", "video"], ["视频", "video"],
  ["audio", "audio"], ["音频", "audio"], ["text", "text"], ["文本", "text"],
]);
const marker = /\{\{\s*(mixed|ref|image|video|audio|text)\s*(\d+)\s*\}\}|@(图片|图|视频|音频|文本|参考|image|video|audio|text)\s*(\d+)|\{\{node:([^{}\r\n]{1,512})\}\}/gi;

// 先按源画布的输入顺序定位，再按通过端口校验的全部输入编号。文本也占用 Toonflow 的参考序号。
export function convertPromptReferences(canvas: SourceCanvas, accepted: SourceCanvas["edges"], warnings: Set<string>) {
  const nodes = new Map(canvas.nodes.map(node => [node.id, node]));
  const incoming = Map.groupBy(canvas.edges, edge => edge.target);
  const inputs = Map.groupBy(accepted, edge => edge.target);
  for (const node of canvas.nodes) {
    if (!node.prompt || node.kind === "group" || node.kind === "text") continue;
    const order = new Map(inputs.get(node.id)?.map(({ source }, index) => [source, index + 1]));
    const sources = [...new Set(incoming.get(node.id)?.map(edge => edge.source))];
    // 缺失端点的类型未知，后续的分类编号不再可靠。明确的节点 ID 和全部输入序号仍可使用。
    const unknown = sources.findIndex(id => !nodes.has(id));
    const known = unknown < 0 ? sources : sources.slice(0, unknown);
    const groups = Map.groupBy(known, id => nodes.get(id)!.kind);
    const media = known.filter(id => ["image", "video", "audio"].includes(nodes.get(id)!.kind));
    const missing = new Set<string>();
    node.prompt = node.prompt.replace(marker, (token, template, number, mention, position, nodeId) => {
      const category = (template || mention || "").toLowerCase();
      const kind = categories.get(category);
      const slots = kind ? groups.get(kind) : category === "mixed" ? media : sources;
      const source = nodeId ?? slots?.[Number(number ?? position) - 1];
      const index = source && order.get(source);
      if (index) return `{{ref ${index}}}`;
      missing.add(token);
      // 编辑器会自动解析小写 ref，避免将失效标记绑定到同序号的其他输入。
      return /^\{\{ref \d+\}\}$/.test(token) ? token.replace("ref", "Ref") : token;
    });
    if (missing.size) {
      const labels = [...missing].filter(token => !/^\{\{node:/i.test(token) && token.length <= 32).slice(0, 3);
      const detail = labels.length ? `（${labels.join("、")}${labels.length < missing.size ? "等" : ""}）` : "";
      warnings.add(`“${node.name?.trim() || "生成节点"}”的提示词有 ${missing.size} 个引用${detail}无法匹配输入连线，已保留为文本，请核对。`);
    }
  }
}
