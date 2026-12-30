import type { Page } from "@toonflow/tool-browser/host";
import type { SourceNode } from "./types";

export function record(value: unknown): Record<string, unknown> {
  // RunningHub 把画布在响应中编码了两次。
  for (let depth = 0; depth < 2 && typeof value === "string"; depth++) {
    try { value = JSON.parse(value); } catch { return {}; }
  }
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function str(value: unknown) {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

export function num(value: unknown) {
  const text = str(value).trim().replace(/px$/, "");
  return text ? Number(text) : NaN;
}

// 普通 Flow 节点的变换相对于画布，外层视口的平移和缩放不参与存档。
export function flowPosition(transform: string) {
  const match = /^(translate|translate3d|matrix|matrix3d)\(([^)]+)\)/.exec(transform.trim());
  const args = match?.[2].split(",") ?? [];
  const index = match?.[1] === "matrix3d" ? 12 : match?.[1] === "matrix" ? 4 : 0;
  return { x: num(args[index]), y: num(args[index + 1]) };
}

export function edges(value: unknown) {
  return list(value).map(item => {
    const edge = record(item);
    return { source: str(edge.source), target: str(edge.target) };
  });
}

export async function flowEdges(page: Page, warnings: string[]) {
  const labels = await page.$$eval(".react-flow__edge", elements => elements.map(el => el.getAttribute("aria-label") ?? ""));
  const connections = labels.flatMap(label => {
    const match = /^Edge from (\S+) to (\S+)/i.exec(label);
    return match ? [{ source: match[1], target: match[2] }] : [];
  });
  if (labels.length > connections.length) warnings.push(`${labels.length - connections.length} 条连线无法识别起点或终点，将跳过。`);
  return connections;
}

export function kind(value: unknown): SourceNode["kind"] | undefined {
  const type = str(value).toLowerCase();
  return (["group", "video", "audio", "image", "text"] as const).find(name => type.includes(name));
}
