import { modelChoices } from "@/stores/settings";
import { useWorkspaceStore } from "@/stores/workspace";
import { readAgentEvents } from "@/components/agent/replyStream";
import type { AgentEvent } from "@toonflow/server/agent/types";

export interface AgentTextOptions {
  signal?: AbortSignal;
  onDelta?: (delta: string) => void;
  model?: { providerId: string; modelId: string };
}

/** 单轮文本生成：使用当前工作区与首选模型走 /api/agent 流式返回。 */
export async function requestAgentText(prompt: string, options: AgentTextOptions = {}) {
  const directory = useWorkspaceStore().project?.directory;
  if (!directory) throw new Error("请先选择工作目录");
  const model = options.model ?? modelChoices.value[0];
  if (!model) throw new Error("没有可用的 AI 模型，请先在设置中配置模型");
  const signal = options.signal ?? new AbortController().signal;
  const response = await fetch("/api/agent", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-toonflow-workspace": "1" },
    signal,
    body: JSON.stringify({
      prompt,
      directory,
      runId: crypto.randomUUID(),
      providerId: model.providerId,
      modelId: model.modelId,
    }),
  });

  let fullText = "";
  for await (const event of readAgentEvents<AgentEvent>(response, signal)) {
    if (event.type !== "text") continue;
    const delta = event.delta ?? "";
    fullText += delta;
    options.onDelta?.(delta);
  }
  if (!fullText.trim()) throw new Error("AI 未返回任何文本内容");
  return fullText;
}

/** 从 AI 输出中提取最外层 JSON，容忍 markdown 包裹与前后说明。 */
export function extractJsonBlock(text: string): unknown {
  const trimmed = text.trim();
  try { return JSON.parse(trimmed); } catch { /* 继续提取代码块 */ }
  const codeBlock = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (codeBlock) {
    try { return JSON.parse(codeBlock[1]!.trim()); } catch { /* 继续提取对象 */ }
  }
  const objectBlock = trimmed.match(/\{[\s\S]*\}/);
  if (objectBlock) {
    try { return JSON.parse(objectBlock[0]!); } catch { /* 继续提取数组 */ }
  }
  const arrayBlock = trimmed.match(/\[[\s\S]*\]/);
  if (arrayBlock) {
    try { return JSON.parse(arrayBlock[0]!); } catch { /* 无法提取 */ }
  }
  throw new Error("无法从 AI 输出中提取有效的 JSON");
}

/** 从 markdown 表格中提取数据行，自动跳过表头与分隔行。 */
export function parseMarkdownTable(text: string): string[][] {
  const rows: string[][] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("|")) continue;
    const cells = trimmed.replace(/^\|/, "").replace(/\|$/, "").split("|").map(cell => cell.trim());
    if (!cells.some(Boolean)) continue;
    if (cells.every(cell => /^:?-{2,}:?$/.test(cell))) continue;
    if (rows.length === 0 && /^(镜号|序号|shot|no\.?)$/i.test(cells[0] ?? "")) continue;
    rows.push(cells);
  }
  return rows;
}

export function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** clipboard 优先，失败时退回隐藏 textarea + execCommand。 */
export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand("copy");
    document.body.removeChild(textarea);
    return copied;
  }
}
