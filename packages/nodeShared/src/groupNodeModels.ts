import type { Ref } from "vue";
import type { NodeAiModel } from "@toonflow/nodes-scaffold/nodeAi";

// 多租户站点名称，单机为空。节点是独立构建的，读不到宿主的 store，由宿主 stores/multiTenant 把它（响应式）挂在这个全局键上。
// ACT: 只有这一项宿主信息，先用全局键传；节点需要更多宿主信息时再并入节点宿主接口（toonflowNodeHost）。
export const platformNameKey = Symbol.for("toonflow.platformName");

export function getPlatformName() {
  return (globalThis as { [platformNameKey]?: Readonly<Ref<string>> })[platformNameKey]?.value ?? "";
}

// 多租户平台模型的供应商名（分组名、费用提醒标题）用站点名称，不用目录里固定的名称。
export function getNodeProviderLabel(model: Pick<NodeAiModel, "providerId" | "providerLabel">) {
  return model.providerId === "multiTenant" && getPlatformName() || model.providerLabel;
}

export function getNodeModelLabel(model: Pick<NodeAiModel, "providerId" | "providerLabel" | "label">) {
  return `${getNodeProviderLabel(model)} / ${model.label}`;
}

export function groupNodeModels<T extends Pick<NodeAiModel, "providerId" | "providerLabel">>(models: readonly T[]) {
  return [...Map.groupBy(models, item => item.providerId)].map(([id, items]) => ({
    id, label: getNodeProviderLabel(items[0]!), models: items,
  })).sort((left, right) => Number(right.id.toLowerCase() === "toonflow") - Number(left.id.toLowerCase() === "toonflow"));
}
