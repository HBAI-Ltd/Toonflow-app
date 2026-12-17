<template>
  <svg class="alignmentGuides" aria-hidden="true">
    <path :d="paths.alignment" />
    <path class="spacingGuide" :d="paths.spacing" />
  </svg>
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { useNodeAlignment } from "../nodeAlignment";

// 传入计算属性本身，由本组件渲染时读取：辅助线在拖动吸附时逐帧变化，只重渲本组件；
// 在 VueFlow 插槽里直接读取会让 VueFlow 及插槽内的全部面板逐帧重渲。
const props = defineProps<{ lines: ReturnType<typeof useNodeAlignment>["lines"] }>();

// 对齐线、间距标记各合成一条常驻路径，吸附变化时只改 d 属性：逐条增删元素会让画布在拖动中反复重算样式和布局。
const paths = computed(() => {
  const toPath = (spacing: boolean) => props.lines.value
    .filter(line => !!line.class === spacing)
    .map(({ x1, y1, x2, y2 }) => `M${x1} ${y1}L${x2} ${y2}`)
    .join("");
  return { alignment: toPath(false), spacing: toPath(true) };
});
</script>

<style lang="scss" scoped>
.alignmentGuides {
  position: absolute;
  inset: 0;
  z-index: 5;
  width: 100%;
  height: 100%;
  overflow: visible;
  pointer-events: none;
  // 半透明，与同色的未激活连线区分开。
  opacity: 0.3;

  // 与未激活连线同为灰色系，随主题切换；激活连线用主题色。
  path {
    fill: none;
    stroke: var(--vf-connection-path);
    stroke-width: 1;
    stroke-dasharray: 4 4;

    &.spacingGuide {
      stroke-dasharray: none;
    }
  }
}
</style>
