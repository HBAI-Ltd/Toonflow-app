import type { CanvasContext } from "@toonflow/tools-scaffold/runtime";

// ACT: 只把画布节点的真实产物转成登记草稿。无 outputs.*.value.url 的节点被过滤，
// 不拼接、不构造占位路径；是否可登记仍由 registerAsset 的路径边界校验决定。

export interface AssetCandidate {
  nodeId: string;
  label: string;
  path: string;
  outputId: string;
}

export interface AssetDraft {
  nodeId: string;
  label: string;
  path: string;
  kind: string;
  ownerId: string;
  source: "canvas";
}

export async function listNodeCandidates(
  canvasContext: CanvasContext | undefined,
  nodeIds?: string[],
): Promise<AssetCandidate[]> {
  if (!canvasContext?.readNodeCandidates) return [];
  const nodes = await canvasContext.readNodeCandidates(nodeIds);
  const candidates: AssetCandidate[] = [];
  for (const node of nodes) {
    for (const output of node.outputs) {
      if (typeof output.url !== "string" || !output.url.trim()) continue;
      candidates.push({
        nodeId: node.nodeId,
        label: node.label || output.label || node.nodeId,
        path: output.url,
        outputId: output.id,
      });
    }
  }
  return candidates;
}

export function toAssetDraft(candidate: AssetCandidate, kind: string, ownerId: string): AssetDraft {
  return {
    nodeId: candidate.nodeId,
    label: candidate.label,
    path: candidate.path,
    kind,
    ownerId,
    source: "canvas",
  };
}