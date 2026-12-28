import { Zip, ZipPassThrough } from "fflate";
import type { GraphNode, useVueFlow } from "@vue-flow/core";
import { getAssetOutputs } from "@toonflow/nodes-scaffold/connection";
import { isNodeOutput, type NodeOutput } from "@toonflow/nodes-scaffold/values";
import { mediaMimeTypes } from "@toonflow/node-shared/mediaTypes";
import saveFile from "@/lib/saveFile";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { copyNodeData, isNodeReady } from "./useDeferredNodes";

function downloadOutputs(node: GraphNode) {
  const data = node.data ?? {};
  const outputs = getAssetOutputs(data);
  // 新导入且还未挂载的节点可能只有输出值，尚未写入端口快照。
  if (!data.handles?.length && !isNodeReady(node)) {
    for (const [label, output] of Object.entries(data.outputs ?? {})) {
      if (isNodeOutput(output) && (output.dataType !== "STRING" || output.value.trim())) outputs.push({ label, output });
    }
  }
  if (node.type === "remote-textNode" && !outputs.length && typeof data.textSnapshot === "string" && data.textSnapshot.trim()) {
    outputs.push({ label: "文本", output: { dataType: "STRING", value: data.textSnapshot } });
  }
  return outputs.filter(({ output }) => typeof output.value !== "object" || (!/[:\0]/.test(output.value.url)
    && output.value.url.split(/[\\/]/).every(part => part && part !== "." && part !== "..")));
}

export function countDownloadFiles(nodes: GraphNode[]) {
  let count = 0;
  for (const node of nodes) {
    const outputs = downloadOutputs(node);
    // 正文尚未读取时文件数待定，框选不触发磁盘读取。
    if (!outputs.length && node.type === "remote-textNode" && node.data?.textPath && !node.data.outputs?.text) return;
    count += outputs.length;
  }
  return count;
}

function outputExtension(node: GraphNode, output: NodeOutput) {
  if (output.dataType === "STRING") {
    if (node.type !== "remote-textNode") return "txt";
    const format = node.data?.subtitleFormat;
    return format === "srt" || format === "vtt" ? format : "md";
  }
  if (typeof output.value !== "object") return "json";
  const suffix = output.value.url.match(/\.([a-z0-9]{1,10})$/i)?.[1]?.toLowerCase();
  if (suffix && (output.dataType === "FILE" || Object.hasOwn(mediaMimeTypes, suffix))) return suffix;
  const type = output.value.mimeType.split(";")[0]!.trim().toLowerCase();
  return Object.keys(mediaMimeTypes).find(key => mediaMimeTypes[key] === type) ?? "bin";
}

function archiveName(label: string, extension: string, order: string) {
  const clean = label.replace(/[\\/:*?"<>|\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "_").trim();
  const base = clean.toLowerCase().endsWith("." + extension) ? clean.slice(0, -extension.length - 1) : clean;
  // 文件名预留序号和扩展名，按每个字符最多 4 个 UTF-8 字节控制在 255 字节内。
  return order + " " + (Array.from(base).slice(0, 56).join("").replace(/[. ]+$/, "") || "素材") + "." + extension;
}

export async function downloadSelection(directory: string, nodes: GraphNode[], flow: ReturnType<typeof useVueFlow>, signal: AbortSignal,
  onProgress: (completed: number, total: number) => void) {
  signal.throwIfAborted();
  const files = useWorkspaceFiles(directory);
  const entries: { label: string; extension: string; content: { path: string } | { text: string } }[] = [];
  for (const node of nodes) {
    const outputs = downloadOutputs(node);
    // 落盘的正文不随画布快照保存。等节点读取结束，避免漏掉加载中的文本。
    if (!outputs.length && node.type === "remote-textNode" && node.data?.textPath) {
      const { textSnapshot } = await copyNodeData(flow, node);
      signal.throwIfAborted();
      if (typeof textSnapshot === "string" && textSnapshot.trim()) {
        outputs.push({ label: "文本", output: { dataType: "STRING", value: textSnapshot } });
      }
    }
    const label = String(node.data?.label || "未命名节点");
    for (const item of outputs) {
      const { value } = item.output;
      entries.push({
        label: outputs.length > 1 ? label + "-" + item.label : label,
        extension: outputExtension(node, item.output),
        content: typeof value === "object" ? { path: value.url } : { text: String(value) },
      });
    }
  }
  if (nodes.some(node => flow.findNode(node.id) !== node)) throw new Error("节点已变化，请重新下载");
  if (!entries.length) throw new Error("选中的节点没有可下载的素材");
  if (entries.length > 65535) throw new Error("单个 ZIP 最多包含 65535 个文件，请分批下载");
  return saveFile(async () => {
    onProgress(0, entries.length);
    // ACT: 工作区逐个读取原文件，媒体直接写入 ZIP。保存接口接收完整 Blob，超过 512 MB 需改为流式保存。
    const chunks: Blob[] = [];
    let size = 0;
    const archive = new Zip((error, data) => {
      if (error) throw error;
      size += data.byteLength;
      if (size > 512 * 1024 * 1024) throw new Error("打包文件超过 512 MB，请分批下载");
      chunks.push(new Blob([data]));
    });
    const encoder = new TextEncoder();
    for (const [index, { label, extension, content }] of entries.entries()) {
      signal.throwIfAborted();
      const bytes = "path" in content ? new Uint8Array(await files.read(content.path)) : encoder.encode(content.text);
      signal.throwIfAborted();
      const order = String(index + 1).padStart(String(entries.length).length, "0");
      const entry = new ZipPassThrough(archiveName(label, extension, order));
      archive.add(entry);
      entry.push(bytes, true);
      onProgress(index + 1, entries.length);
    }
    archive.end();
    return new Blob(chunks, { type: "application/zip" });
  }, "选中素材.zip");
}
