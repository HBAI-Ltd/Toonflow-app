import { nodeSlotMetadataSchema, type NodeSlotMetadata } from "@toonflow/plugin-server/nodeSlots";

export { nodeSlotMetadataSchema };
export type { NodeSlotMetadata, NodeSlotRegistration } from "@toonflow/plugin-server/nodeSlots";

export function nodeEntry(slotOnly?: boolean) {
  return slotOnly ? "src/index.ts" : "src/index.vue";
}

// 仅在构建时声明槽位能力，读取既有插件时不能假定它带有支持扩展的骨架。
export function buildSlotMetadata(config: NodeSlotMetadata) {
  const metadata = nodeSlotMetadataSchema.parse(config);
  metadata.supportedSlots ??= metadata.slotOnly ? [] : ["top", "bottom"];
  return metadata;
}
