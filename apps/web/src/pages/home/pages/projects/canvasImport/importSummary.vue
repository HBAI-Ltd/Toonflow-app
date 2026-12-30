<template>
  <aside class="importSummary" aria-label="画布内容">
    <div class="summaryTitle">
      <icon-circle-check :size="19" aria-hidden="true" />
      <strong>画布检测完成</strong>
    </div>
    <dl class="counts" role="status">
      <div v-for="item in counts" :key="item.label" class="count">
        <dt><component :is="item.icon" :size="15" aria-hidden="true" />{{ item.label }}</dt>
        <dd>{{ item.value }}</dd>
      </div>
    </dl>
    <ul v-if="canvas.warnings.length" class="warnings" aria-label="导入提示">
      <li v-for="(warning, index) in canvas.warnings" :key="index">
        <icon-alert-circle :size="16" aria-hidden="true" /><span>{{ warning }}</span>
      </li>
    </ul>
    <slot />
  </aside>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { IconAlertCircle, IconBoxMultiple, IconCircleCheck, IconPhotoVideo, IconVectorBezier2 } from "@tabler/icons-vue";
import type { ImportCanvas } from "@toonflow/contracts/canvasImport";

const props = defineProps<{ canvas: ImportCanvas }>();
const counts = computed(() => [
  { label: "节点", icon: IconBoxMultiple, value: props.canvas.nodes.length },
  { label: "连线", icon: IconVectorBezier2, value: props.canvas.edges.length },
  { label: "素材", icon: IconPhotoVideo, value: new Set(props.canvas.nodes.flatMap(node => [node.asset, ...(node.history ?? [])]).filter(Boolean)).size },
]);
</script>

<style lang="scss" scoped>
.importSummary {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
  line-height: 1.6;
  overflow-wrap: anywhere;
  .summaryTitle {
    display: flex;
    gap: 7px;
    align-items: center;
    color: var(--el-text-color-primary);
    font-size: 15px;
    svg { color: var(--el-color-success); }
  }
  .counts {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    margin: 0;
    padding-block: 14px;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: var(--ui-radius-large);
    background: var(--el-fill-color-extra-light);

    .count {
      display: flex;
      align-items: center;
      flex-direction: column;
      gap: 6px;
      & + .count { border-inline-start: 1px solid var(--el-border-color-light); }
      dt { display: flex; gap: 4px; align-items: center; font-size: 13px; }
      dd {
        margin: 0;
        color: var(--el-text-color-primary);
        font-size: 22px;
        font-weight: 600;
        line-height: 1.15;
        font-variant-numeric: tabular-nums;
      }
    }
  }
  .warnings {
    max-height: 130px;
    overflow: auto;
    margin: 0;
    padding: 10px 12px;
    list-style: none;
    background: var(--el-color-warning-light-9);
    border-radius: var(--ui-radius);
    font-size: 13px;
    li {
      display: flex;
      align-items: flex-start;
      gap: 7px;
      & + li { margin-top: 6px; }
      svg { flex-shrink: 0; color: var(--el-color-warning); margin-top: 2px; }
    }
  }
}
</style>
