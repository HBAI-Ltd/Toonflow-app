import { publicWeb } from "@/stores/multiTenant";

export type WorkspaceTarget = Record<string, string | number>;

// 多租户工作区以项目编号代替绝对目录。画布编号是项目内的相对文件名。
export function workspaceTarget(directory?: string, canvasId?: string): WorkspaceTarget | undefined {
  if (!publicWeb.value || !directory || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(directory)) return;
  if (!canvasId) return { projectId: directory };
  if (/[\\:\u0000-\u001f]/.test(canvasId) || canvasId.split("/").some(part => !part || part === "." || part === "..")) return;
  return { projectId: directory, canvasId };
}

export function nodeTarget(canvas: WorkspaceTarget | undefined, nodes: readonly { id: string; type?: string }[]): WorkspaceTarget | undefined {
  const node = nodes[0];
  if (!canvas?.canvasId || !node?.id || !node.type || /[\\/:\u0000-\u001f]/.test(node.id + node.type)) return;
  // 多选以首个节点为锚点，只提供数量，不传完整节点、连线或数据。
  return { ...canvas, nodeId: node.id, nodeType: node.type, selectionCount: nodes.length };
}
