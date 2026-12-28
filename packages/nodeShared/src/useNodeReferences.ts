import { computed, h, inject, nextTick, onScopeDispose, provide, ref, render, shallowRef, type InjectionKey, type ShallowRef } from "vue";
import { useNode, useVueFlow } from "@vue-flow/core";
import { IconMusic } from "@tabler/icons-vue";
import { isTypeCompatible, validateConnection, type NodeData } from "@toonflow/nodes-scaffold/connection";
import { useNodeEvent } from "@toonflow/nodes-scaffold/nodeEvent";
import { useNodeInputs } from "@toonflow/nodes-scaffold/nodeInputs";
import { isNodeOutput, type NodeInputValue, type NodeMediaValue } from "@toonflow/nodes-scaffold/values";
import type { MentionItem } from "x-sender";

export type ReferenceMention = MentionItem & { value: string; edgeId?: string; label?: string; category?: string; dataType?: string; previewable?: boolean; unavailable?: boolean };
export type MaterialMention = {
  id: string;
  name: string;
  dataType: "IMAGE" | "VIDEO" | "AUDIO" | "STRING";
  source: string;
  sourceHandle: string;
  disabled: boolean;
  media?: NodeMediaValue;
};
type ReferenceSource = Pick<NodeInputValue, "source" | "sourceHandle">;
export const addedReferenceKey: InjectionKey<ShallowRef<ReferenceSource | undefined>> = Symbol("addedReference");
export const highlightedReferenceKey: InjectionKey<ShallowRef<string | undefined>> = Symbol("highlightedReference");
export const restoreReferenceOrderKey: InjectionKey<(order: string[]) => void> = Symbol("restoreReferenceOrder");

const audioIconElement = document.createElement("div");
render(h(IconMusic, { color: "#409eff" }), audioIconElement);
const audioAvatar = `data:image/svg+xml,${encodeURIComponent(audioIconElement.innerHTML)}`;
render(null, audioIconElement);

export function useNodeReferences(handleId = "in") {
  const { id, node } = useNode<NodeData & { referenceOrder?: Record<string, string[]> }>();
  const flow = useVueFlow();
  const { findNode, removeEdges } = flow;
  const { getTargetEdges } = useNodeInputs(flow);
  const selectNodeAsset = inject<((targetId: string, targetHandleId: string) => Promise<ReferenceSource | undefined>) | undefined>("selectNodeAsset", undefined);
  let disposed = false;
  onScopeDispose(() => { disposed = true; });
  const inputValues = ref<NodeInputValue[]>([]);
  provide(highlightedReferenceKey, shallowRef<string>());
  const previews = ref(new Map<string, string>());
  const refList = computed({
    get() {
      const order = new Map(node.data.referenceOrder?.[handleId]?.map((key, index) => [key, index]));
      return [...inputValues.value].sort((a, b) => (order.get(referenceKey(a)) ?? order.size) - (order.get(referenceKey(b)) ?? order.size));
    },
    set(values: NodeInputValue[]) {
      node.data.referenceOrder = { ...node.data.referenceOrder, [handleId]: values.map(referenceKey) };
    },
  });
  // 协作回放时恢复的边会追加在末尾，只有其他引用仍保持原顺序时才把本次恢复项插回原位。
  provide(restoreReferenceOrderKey, order => {
    const current = refList.value.map(referenceKey);
    if (order.length !== current.length || order.every((key, index) => key === current[index])) return;
    if (current.some(key => !order.includes(key))) return;
    node.data.referenceOrder = { ...node.data.referenceOrder, [handleId]: order };
  });
  const edgeIds = computed(() => {
    const result = new Map<string, string>();
    for (const edge of getTargetEdges(id)) {
      if (edge.targetHandle === handleId && edge.sourceHandle && "id" in edge && typeof edge.id === "string") {
        result.set(referenceKey({ source: edge.source, sourceHandle: edge.sourceHandle }), edge.id);
      }
    }
    return result;
  });
  const referenceMentions = computed<ReferenceMention[]>(() => refList.value.flatMap((item, index) =>
    typeof item.dataType === "string" && ["IMAGE", "VIDEO", "AUDIO", "STRING", "FILE"].includes(item.dataType)
      ? [{
          id: referenceKey(item),
          edgeId: edgeIds.value.get(referenceKey(item)),
          label: findNode<NodeData>(item.source)?.data.label?.trim() || item.source,
          dataType: item.dataType,
          name: item.dataType === "AUDIO"
            ? `参考 ${index + 1}：${findNode<NodeData>(item.source)?.data.label?.trim() || item.value?.url.split(/[\\/]/).pop() || "音频"}`
            : `参考 ${index + 1}`,
          value: `{{ref ${index + 1}}}`,
          avatar: item.dataType === "AUDIO" ? audioAvatar : previews.value.get(referenceKey(item)) || undefined,
          previewable: item.dataType === "IMAGE" || item.dataType === "VIDEO",
        }]
      : []
  ));
  const materialMentions = computed<MaterialMention[]>(() => {
    const connected = new Set(flow.getEdges.value.filter(edge => edge.target === id && edge.targetHandle === handleId).map(edge => edge.source));
    const targetHandle = node.data.handles?.find(handle => handle.type === "target" && handle.id === handleId);
    return flow.getNodes.value.flatMap(sourceNode => {
      if (sourceNode.id === id || connected.has(sourceNode.id)) return [];
      const data = sourceNode.data as NodeData;
      return (data.handles ?? []).flatMap<MaterialMention>(handle => {
        if (handle.type !== "source") return [];
        const output = data.outputs?.[handle.id];
        const valid = isNodeOutput(output) && isTypeCompatible(output.dataType, handle.dataType);
        const dataType = valid ? output.dataType : (Array.isArray(handle.dataType) ? handle.dataType : handle.dataType.split(","))
          .map(type => type.trim()).find(type => ["IMAGE", "VIDEO", "AUDIO", "STRING"].includes(type));
        if (dataType !== "IMAGE" && dataType !== "VIDEO" && dataType !== "AUDIO" && dataType !== "STRING") return [];
        const connection = { source: sourceNode.id, sourceHandle: handle.id, target: id, targetHandle: handleId };
        return [{
          id: referenceKey(connection),
          name: data.label?.trim() || sourceNode.id,
          dataType,
          source: sourceNode.id,
          sourceHandle: handle.id,
          disabled: !valid || (output.dataType === "STRING" && !output.value.trim()) || !flow.nodesConnectable.value
            || !targetHandle || !isTypeCompatible(output.dataType, targetHandle.dataType)
            || sourceNode.connectable === false || node.connectable === false
            || !validateConnection(connection, { sourceNode, targetNode: node, nodes: flow.getNodes.value, edges: flow.getEdges.value }),
          media: valid && (output.dataType === "IMAGE" || output.dataType === "VIDEO" || output.dataType === "AUDIO") ? output.value : undefined,
        }];
      });
    });
  });

  // 只通知本地手动连线、选材产生的引用。等待新卡片挂载，重开节点和协作同步时不重播。
  const addedReference = shallowRef<ReferenceSource>();
  provide(addedReferenceKey, addedReference);
  flow.onConnect(({ source, sourceHandle, target, targetHandle }) => {
    if (target !== id || targetHandle !== handleId || sourceHandle == null) return;
    void nextTick(() => { addedReference.value = { source, sourceHandle }; });
  });

  async function selectedMention(source: ReferenceSource) {
    await nextTick();
    if (disposed) return;
    const key = referenceKey(source);
    const mention = referenceMentions.value.find(item => item.id === key);
    if (mention) addedReference.value = { source: source.source, sourceHandle: source.sourceHandle };
    return mention;
  }

  async function selectMaterialReference(referenceId: string) {
    if (disposed || findNode(id) !== node) return;
    const current = materialMentions.value.find(item => item.id === referenceId);
    if (!current || current.disabled) return;
    flow.addEdges({ id: crypto.randomUUID(), source: current.source, sourceHandle: current.sourceHandle, target: id, targetHandle: handleId });
    return selectedMention(current);
  }

  async function selectAssetReference() {
    if (disposed || findNode(id) !== node) return;
    if (!selectNodeAsset) throw new Error("当前画布未提供素材库选择能力");
    const source = await selectNodeAsset(id, handleId);
    if (source) return selectedMention(source);
  }

  useNodeEvent().on(`input:${handleId}`, (values) => {
    inputValues.value = values;
    const ids = new Set(values.filter(item => item.dataType === "IMAGE" || item.dataType === "VIDEO").map(referenceKey));
    for (const key of previews.value.keys()) {
      if (!ids.has(key)) previews.value.delete(key);
    }
  });

  function setReferencePreview(item: NodeInputValue, url: string) {
    previews.value.set(referenceKey(item), url);
  }

  function removeReference(item: NodeInputValue) {
    removeEdges(edges => edges.filter(edge =>
      edge.target === id && edge.targetHandle === handleId && edge.source === item.source && edge.sourceHandle === item.sourceHandle
    ));
  }

  return { refList, referenceMentions, materialMentions, selectMaterialReference, selectAssetReference, setReferencePreview, removeReference };
}

export function referenceKey(item: ReferenceSource) {
  return encodeURIComponent(JSON.stringify([item.source, item.sourceHandle]));
}
