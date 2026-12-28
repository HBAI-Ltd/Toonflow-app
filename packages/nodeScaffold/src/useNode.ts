import { computed, getCurrentInstance, inject, readonly, ref, type Component, type Ref } from "vue";
import { useNode as useFlowNode, useVueFlow } from "@vue-flow/core";
import { unavailablePluginDB, type PluginDB } from "@toonflow/plugin-server/pluginDB";
import { isTypeCompatible, type NodeData, type NodeHandle } from "./connection";
import { isNodeOutput, type NodeOutputs } from "./values";
import { useNodeEvent } from "./nodeEvent";
import { nodeTools } from "./nodeTools";
import { useNodeFiles } from "./workspaceFiles";
import { useNodeAi } from "./nodeAi";
import { useNodeModel } from "./nodeModel";
import { useNodeFfmpeg } from "./nodeFfmpeg";
import { useNodeAsr } from "./nodeAsr";
import { useNodeServer } from "./nodeServer";
import { useNodePreviewReady } from "./useNodePreviewReady";
import type { NodeDocumentContext } from "./nodeDocument";

export type NodeOptions<T extends NodeOutputs = NodeOutputs> = {
  label?: string;
  icon?: Component;
  handles?: NodeHandle[];
  outputs?: T;
  onModelsChanged?: () => unknown;
};

const pendingInternals = new Map<(ids: string[]) => void, Set<string>>();

// ACT: 媒体加载完成各在独立任务中触发测量，逐个同步测量会让每次都强制整页布局；同一画布的请求合并到下一帧统一测量。
function scheduleNodeInternals(update: (ids: string[]) => void, id: string) {
  const ids = pendingInternals.get(update);
  if (ids) return void ids.add(id);
  pendingInternals.set(update, new Set([id]));
  requestAnimationFrame(() => {
    const queued = pendingInternals.get(update);
    pendingInternals.delete(update);
    if (queued?.size) update([...queued]);
  });
}

export function useNode<T extends NodeOutputs = NodeOutputs>(options: NodeOptions<T> = {}) {
  const { id, node } = useFlowNode<NodeData>();
  const documentContext = inject<NodeDocumentContext | undefined>("nodeDocument", undefined);
  const getNodeConfig = inject<((nodeType: string) => Record<string, unknown>) | undefined>("nodeConfig", undefined);
  const config = computed(() => readonly(getNodeConfig?.(node.type ?? "") ?? {}));
  const previewReady = useNodePreviewReady();
  const { updateNodeInternals } = useVueFlow();
  const defaults = getCurrentInstance()?.type as Pick<NodeOptions, "handles" | "icon"> | undefined;
  const handles = ref<NodeHandle[]>(options.handles ?? structuredClone(defaults?.handles ?? []));
  const savedOutputs = Object.fromEntries(Object.entries(node.data.outputs ?? {}).filter(([handleId, output]) => {
    const handle = handles.value.find(item => item.type === "source" && item.id === handleId);
    const defaultOutput = options.outputs?.[handleId];
    return handle && isNodeOutput(output) && isTypeCompatible(output.dataType, handle.dataType)
      && (!defaultOutput || defaultOutput.dataType === output.dataType);
  }));
  const outputs = ref({ ...options.outputs, ...savedOutputs }) as Ref<T>;
  const nodeProps = computed(() => ({
    previewReady: previewReady.value,
    label: node.data.label ?? options.label,
    icon: options.icon ?? defaults?.icon,
    handles: handles.value,
    outputs: outputs.value,
  }));
  const nodeEvent = useNodeEvent();
  const { getWorkspaceFiles, uploadFile, removeNodeFiles, useFileUrl, pickAsset, pickAssets } = useNodeFiles();

  return {
    id,
    node,
    config,
    db: inject<Readonly<Ref<PluginDB>> | undefined>("nodePluginDB", undefined)?.value ?? unavailablePluginDB,
    previewReady,
    nodeProps,
    handles,
    outputs,
    nodeEvent,
    nodeTools,
    ai: useNodeAi({ onModelsChanged: options.onModelsChanged }),
    model: useNodeModel(),
    ffmpeg: useNodeFfmpeg(),
    asr: useNodeAsr(),
    server: useNodeServer(),
    files: {
      getWorkspaceFiles,
      useFileUrl,
      uploadFile: (file: File) => uploadFile(id, file),
      removeNodeFiles: () => removeNodeFiles(id),
      pickAsset: pickAsset && ((kind: "image" | "video" | "audio") => pickAsset(id, kind)),
      pickAssets: pickAssets && ((accept: string, multiple?: boolean, signal?: AbortSignal) => pickAssets(id, accept, multiple, signal)),
    },
    updateNodeInternals: () => {
      if (!documentContext?.targets.has(id)) scheduleNodeInternals(updateNodeInternals, id);
    },
  };
}
