<template>
  <figure class="routeGraph" :aria-label="translate('转发图谱')">
    <div v-if="tiers.length" class="graphCanvas" :style="{ height: `${layout.height}px` }">
      <div class="publicNode" :style="{ top: `${layout.publicTop}px` }">
        <modelIcon :model="singleModel?.modelId || publicId || label" :src="singleModel?.icon" :size="22" />
        <div class="nodeText">
          <strong>{{ publicId || translate("未命名") }}</strong>
          <span>{{ label }}</span>
        </div>
      </div>
      <svg class="connectors" :height="layout.height" :viewBox="`0 0 ${connectorWidth} ${layout.height}`" preserveAspectRatio="none" aria-hidden="true">
        <path v-for="node in layout.nodes" :key="node.target.key" :class="{ primaryLine: node.tierIndex === 0, openLine: node.target.open }"
          :d="`M0 ${layout.publicCenter} C ${connectorWidth / 2} ${layout.publicCenter}, ${connectorWidth / 2} ${node.center}, ${connectorWidth} ${node.center}`" />
      </svg>
      <template v-for="tier in layout.tiers" :key="tier.weight">
        <p class="tierLabel" :style="{ top: `${tier.top}px` }">
          <span class="tierBadge" :class="{ primaryTier: tier.index === 0 }">{{ tier.index === 0 ? translate("优先") : t`失败后第 ${tier.index} 档` }}</span>
          {{ t`权重 ${tier.weight}` }}<template v-if="tier.count > 1"> · {{ translate("同档随机分流") }}</template>
        </p>
      </template>
      <div v-for="node in layout.nodes" :key="node.target.key" class="targetNode" :class="{ openNode: node.target.open }" :style="{ top: `${node.top}px` }">
        <modelIcon :model="node.target.modelId" :src="node.target.icon" :size="18" />
        <div class="nodeText">
          <strong :title="node.target.modelId">{{ node.target.modelId }}</strong>
          <span :title="node.target.providerLabel">{{ node.target.providerLabel }}</span>
        </div>
        <el-tag v-if="node.target.open" type="danger" size="small" effect="plain">{{ translate("熔断中") }}</el-tag>
        <el-tag v-else-if="node.target.failures" type="warning" size="small" effect="plain">{{ t`连续失败 ${node.target.failures}` }}</el-tag>
      </div>
    </div>
    <p v-else class="emptyGraph">{{ translate("还没有转发模型，请在列表里勾选") }}</p>
    <figcaption class="graphNote">{{ translate("权重从 0 开始，数字越小越先用，同一权重随机分流；失败或熔断后往下一档转发。") }}</figcaption>
  </figure>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { t, translate } from "@toonflow/i18n/vue";
import { modelIcon } from "@toonflow/model-icons";
import { ElTag } from "element-plus";
import "element-plus/es/components/tag/style/css";

export type GraphTarget = { key: string; modelId: string; icon?: string; providerLabel: string; weight: number; open: boolean; failures: number };
const props = defineProps<{ publicId: string; label: string; targets: GraphTarget[] }>();
const singleModel = computed(() => props.targets.length === 1 ? props.targets[0] : undefined);
const connectorWidth = 72;
const nodeHeight = 48;
const nodeGap = 8;
const labelHeight = 26;
const publicHeight = 56;

// 按权重数字从小到大分档；同一档里的目标随机分流。
const tiers = computed(() => {
  const groups = new Map<number, GraphTarget[]>();
  for (const target of props.targets) groups.set(target.weight, [...groups.get(target.weight) ?? [], target]);
  return [...groups.entries()].sort(([left], [right]) => left - right).map(([weight, items]) => ({ weight, items }));
});

// 右侧节点逐档往下排，左侧对外模型垂直居中，连线画在中间一列。
const layout = computed(() => {
  let y = 0;
  const nodes: { target: GraphTarget; top: number; center: number; tierIndex: number }[] = [];
  const tierRows = tiers.value.map((tier, index) => {
    const top = y;
    y += labelHeight;
    for (const target of tier.items) {
      nodes.push({ target, top: y, center: y + nodeHeight / 2, tierIndex: index });
      y += nodeHeight + nodeGap;
    }
    y += 6;
    return { weight: tier.weight, index, count: tier.items.length, top };
  });
  const height = Math.max(y, publicHeight);
  return { height, nodes, tiers: tierRows, publicTop: (height - publicHeight) / 2, publicCenter: height / 2 };
});
</script>

<style lang="scss" scoped>
.routeGraph {
  margin: 0;
  padding: 16px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  background: var(--el-fill-color-blank);

  .graphCanvas {
    position: relative;
    min-width: 0;

    .publicNode, .targetNode {
      position: absolute;
      display: flex;
      align-items: center;
      gap: 10px;
      box-sizing: border-box;
      border: 1px solid var(--el-border-color);
      border-radius: 8px;
      background: var(--el-bg-color-overlay);

      .nodeText {
        display: grid;
        flex: 1;
        min-width: 0;
        line-height: 1.4;

        strong { overflow: hidden; font-size: 13px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
        span { overflow: hidden; color: var(--el-text-color-secondary); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
      }
    }
    .publicNode {
      inset-inline-start: 0;
      width: 168px;
      height: 56px;
      padding: 0 12px;
      border-color: var(--el-color-primary-light-5);
      background: var(--el-color-primary-light-9);
    }
    .connectors {
      position: absolute;
      top: 0;
      inset-inline-start: 168px;
      width: 72px;
      overflow: visible;

      path { fill: none; stroke: var(--el-border-color-dark); stroke-width: 1.5; stroke-dasharray: 4 4; }
      .primaryLine { stroke: var(--el-color-primary); stroke-dasharray: none; }
      .openLine { stroke: var(--el-color-danger); stroke-dasharray: 2 4; }
      &:dir(rtl) { transform: scaleX(-1); }
    }
    .tierLabel {
      position: absolute;
      inset-inline: 240px 0;
      display: flex;
      align-items: center;
      gap: 6px;
      height: 26px;
      margin: 0;
      color: var(--el-text-color-secondary);
      font-size: 12px;

      .tierBadge {
        padding: 0 6px;
        border-radius: 4px;
        background: var(--el-fill-color);
        color: var(--el-text-color-regular);
        line-height: 18px;

        &.primaryTier { background: var(--el-color-primary-light-9); color: var(--el-color-primary); }
      }
    }
    .targetNode {
      inset-inline: 240px 0;
      height: 48px;
      padding: 0 10px;

      &.openNode { border-color: var(--el-color-danger-light-5); background: var(--el-color-danger-light-9); }
    }
  }
  .emptyGraph { margin: 0; padding: 24px 0; color: var(--el-text-color-secondary); font-size: 13px; text-align: center; }
  .graphNote { margin-top: 12px; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.6; }
}
</style>
