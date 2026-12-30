import { getBoundsofRects, getTransformForBounds, type Edge, type Node, type Rect } from "@vue-flow/core";
import { isAxiosError } from "axios";
import { importableEdges, type ImportCanvas, type ImportNode } from "@toonflow/contracts/canvasImport";
import { isCanvasCandidate, isProjectCanvas } from "@toonflow/contracts/projectArchive";
import { getMediaMimeType, mediaMimeTypes } from "@toonflow/node-shared/mediaTypes";
import { referenceKey } from "@toonflow/node-shared/useNodeReferences";
import { uploadNodeFile } from "@toonflow/nodes-scaffold/workspaceFiles";
import type useWorkspaceFiles from "@/lib/workspaceFiles";

const labels = { text: "文本", image: "图片", video: "视频", audio: "音频", group: "分组" };

function prepareNodes(nodes: ImportNode[], warnings: string[]) {
  const originals = new Map<string, ImportNode>();
  const ids = new Map<string, string>();
  for (const node of nodes) {
    if (!node || typeof node.id !== "string" || !node.id || ids.has(node.id) || typeof node.kind !== "string" || !Object.hasOwn(labels, node.kind)
      || !Number.isFinite(node.x) || !Number.isFinite(node.y)
      || [node.width, node.height].some(value => value !== undefined && (!Number.isFinite(value) || value <= 0))
      || [node.parentId, node.name, node.prompt, node.text, node.asset].some(value => value !== undefined && typeof value !== "string")
      || (node.generator !== undefined && (node.generator !== true || !["image", "audio", "video"].includes(node.kind)))
      || (node.history !== undefined && (!Array.isArray(node.history) || node.history.some(asset => typeof asset !== "string" || !asset)))) {
      throw new Error("画布节点数据无效或编号重复");
    }
    originals.set(node.id, { ...node });
    ids.set(node.id, crypto.randomUUID());
  }

  // Vue Flow 要求父分组先于子节点出现。逐层展开也能在写入前识别分组循环。
  const ordered: ImportNode[] = [];
  const children = new Map<string, ImportNode[]>();
  let detached = 0;
  for (const item of originals.values()) {
    if (!item.parentId) ordered.push(item);
    else if (originals.get(item.parentId)?.kind === "group") {
      const list = children.get(item.parentId) ?? [];
      list.push(item);
      children.set(item.parentId, list);
    } else {
      detached++;
      delete item.parentId;
      ordered.push(item);
    }
  }
  for (const item of ordered) for (const child of children.get(item.id) ?? []) ordered.push(child);
  if (ordered.length !== nodes.length) throw new Error("画布分组存在循环引用，无法导入");
  if (detached) warnings.push(`${detached} 个节点的原分组不存在，已移到画布顶层`);

  // 从最内层向外补足分组尺寸，给子节点右侧和底部留出空隙。
  for (const item of ordered.toReversed()) {
    if (!item.parentId) continue;
    const parent = originals.get(item.parentId)!;
    parent.width = Math.max(parent.width ?? 0, item.x + Math.max(160, item.width ?? 360) + 24);
    parent.height = Math.max(parent.height ?? 0, item.y + Math.max(120, item.height ?? 300) + 24);
  }
  return { originals, ordered, ids };
}

function mediaFile(blob: Blob, kind: ImportNode["kind"]) {
  if (!blob.size) throw new Error("素材为空");
  if (blob.size > 100 * 1024 * 1024) throw new Error("单个素材超过 100 MB");
  const type = getMediaMimeType({ type: blob.type, name: "" });
  const extension = type === "audio/webm" ? "webm" : Object.keys(mediaMimeTypes).find(key => mediaMimeTypes[key] === type);
  if (!type.startsWith(kind + "/") || !extension || type === "image/svg+xml") throw new Error("素材格式不受支持或与节点不符");
  return new File([blob], `${kind}.${extension}`, { type });
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "导入失败";
}

export async function saveCanvas(
  destination: { files: ReturnType<typeof useWorkspaceFiles>; width: number; height: number },
  canvas: ImportCanvas, loadAsset: (asset: string) => Promise<Blob>,
  onProgress: (done: number, total: number) => void, signal: AbortSignal,
) {
  const { files } = destination;
  if (!Array.isArray(canvas?.nodes) || !Array.isArray(canvas.edges)) throw new Error("画布数据无效");
  const empty = canvas.confirmedEmpty === true && !canvas.nodes.length && !canvas.edges.length;
  if (!canvas.nodes.length && !empty) throw new Error("没有可导入的画布节点");
  const warnings: string[] = [];
  const { ordered, originals, ids } = prepareNodes(canvas.nodes, warnings);
  const edges = importableEdges(canvas).map(({ source, target }) => ({
    id: crypto.randomUUID(), source: ids.get(source)!, target: ids.get(target)!,
    sourceHandle: originals.get(source)!.kind, targetHandle: "in",
  })) satisfies Edge[];
  const inputs = Map.groupBy(edges, edge => edge.target);
  if (edges.length < canvas.edges.length) warnings.push(`${canvas.edges.length - edges.length} 条重复、缺少端点或端口不兼容的连线未导入`);
  const structureOnly = !ordered.some(item => item.kind !== "group" && (item.prompt?.trim() || (item.kind === "text" ? item.text?.trim() : item.asset || item.history?.length)));
  if (structureOnly && !edges.length && !empty && !ordered.some(item => item.generator)) throw new Error("没有可导入的连线、正文、提示词或素材");
  const nodes: Node[] = [];
  const groupOrigins = new Map<string, { x: number; y: number }>();
  let bounds: Rect | undefined;
  let writing = false;
  let hasContent = false;
  let firstAssetFailure: string | undefined;
  try {
    onProgress(0, ordered.length);
    for (const item of ordered) {
      signal.throwIfAborted();
      const { kind, x, y, prompt } = item;
      const id = ids.get(item.id)!;
      const label = item.name?.trim() || labels[kind];
      const group = kind === "group";
      const withHistory = (kind === "image" || kind === "video") && !!item.history?.length;
      const generator = !group && kind !== "text" && (item.generator || prompt?.trim() || inputs.has(id) || withHistory);
      const width = Math.max(160, item.width ?? 360);
      const height = Math.max(120, item.height ?? 300);
      const data: Record<string, unknown> = { label };
      const node: Node = {
        id, type: group ? "canvasGroup" : `remote-${kind}${generator ? "Generation" : ""}Node`,
        position: { x, y }, data,
        ...(group && { connectable: false, expandParent: false }),
        ...(item.parentId && { parentNode: ids.get(item.parentId), expandParent: false }),
      };
      if (group || item.width || item.height) node.style = { width: `${width}px`, height: `${height}px` };
      if (prompt && !group) {
        data.prompt = prompt;
        // 与生成节点的 setPrompt 一致。等端口挂载后由编辑器把 {{ref N}} 转成带稳定 ID 的引用标签。
        data.promptModel = prompt.split(/\r?\n/).map(text => [{ type: "Write", text }]);
        const references = inputs.get(id);
        if (references?.length) data.referenceOrder = { in: references.map(referenceKey) };
        hasContent ||= !!prompt.trim();
      }
      if (kind === "text") {
        const path = `assets/${id}/content.md`;
        writing = true;
        await files.write(path, item.text ?? "", true, signal);
        data.textPath = path;
        hasContent ||= !!item.text?.trim();
      } else if (!group) {
        // 图片和视频生成节点从同一附件目录列出历史结果，outputs 只保存当前版本。
        const versions = new Set(item.asset ? [item.asset, ...(item.history ?? [])] : item.history);
        if (!versions.size && !generator) warnings.push(`“${label}”没有可用素材，已保留空节点`);
        let historyIndex = 0;
        let saved = 0;
        for (const asset of versions) {
          signal.throwIfAborted();
          const primary = asset === item.asset;
          if (!primary) historyIndex++;
          // 逐份下载并写入，避免同时持有多段视频。写入失败必须停止。
          let file: File;
          try { file = mediaFile(await loadAsset(asset), kind); }
          catch (error) {
            signal.throwIfAborted();
            if (isAxiosError(error) && [401, 403, 404, 410].includes(error.response?.status ?? 0)) {
              throw new Error("素材访问权限或导入会话已失效，请返回预览并重新读取画布。", { cause: error });
            }
            const version = primary ? "当前素材" : `历史素材 ${historyIndex}`;
            const message = `“${label}”的${version}未导入：${errorMessage(error)}`;
            firstAssetFailure ??= message;
            warnings.push(message);
            continue;
          }
          signal.throwIfAborted();
          writing = true;
          const url = await uploadNodeFile(files, id, file);
          if (!saved) {
            data.outputs = { [kind]: { dataType: kind.toUpperCase(), value: { url, mimeType: file.type } } };
            if (!primary) warnings.push(`“${label}”已使用历史素材 ${historyIndex} 作为当前结果`);
            hasContent = true;
          }
          saved++;
        }
        if (kind === "audio" && saved > 1) warnings.push(`“${label}”的历史音频已保存在 assets/${id}，音频节点暂不支持切换历史版本`);
      }
      // 存档保留父组内的相对位置。拟合初始视野时使用画布坐标，包含越过组左上边界的子节点。
      const parent = item.parentId ? groupOrigins.get(item.parentId) : undefined;
      const rect = { x: x + (parent?.x ?? 0), y: y + (parent?.y ?? 0), width, height };
      if (group) groupOrigins.set(item.id, rect);
      bounds = bounds ? getBoundsofRects(bounds, rect) : rect;
      nodes.push(node);
      onProgress(nodes.length, ordered.length);
    }
    signal.throwIfAborted();
    if ((!hasContent && !structureOnly) || (!bounds && !empty)) throw new Error(firstAssetFailure ?? "未读取到可导入的正文、提示词或素材");
    const viewport = bounds ? getTransformForBounds(bounds, destination.width, destination.height, 0.1, 1, 0.2) : { x: 0, y: 0, zoom: 1 };
    const path = "画布1.json";
    const content = new TextEncoder().encode(JSON.stringify({ toonflowCanvas: true, nodes, edges, viewport }) + "\n");
    if (!isCanvasCandidate(path, content.byteLength)) throw new Error("画布文件超过 20 MB，请拆分后再导入");
    if (!isProjectCanvas(content)) throw new Error("转换后的画布结构无效");
    writing = true;
    await files.write(path, content.buffer, true, signal);
    return warnings;
  } catch (error) {
    if (!writing) throw error;
    const reason = signal.aborted ? "已中止导入" : errorMessage(error);
    throw new Error(`${reason}。目标文件夹可能已写入部分文件，请检查后再重试。`, { cause: error });
  }
}
