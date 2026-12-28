<template>
  <path class="edgeHalo" :class="{ edgeFlow: light }" :d="curve[0]" :pathLength="pathLength" :style="light?.halo" aria-hidden="true" />
  <base-edge v-bind="$attrs" :path="curve[0]" :labelX="curve[1]" :labelY="curve[2]" />
  <g v-if="light" class="edgeLight" aria-hidden="true">
    <path v-for="(stroke, index) in light.strokes" :key="index" class="edgeFlow" :d="curve[0]" :pathLength="pathLength" :style="stroke" />
  </g>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { BaseEdge, getSimpleBezierPath, type EdgeProps } from "@vue-flow/core";
import { generalSettings } from "@/stores/settings";

defineOptions({ inheritAttrs: false });
const props = defineProps<Pick<EdgeProps, "sourceX" | "sourceY" | "targetX" | "targetY" | "sourcePosition" | "targetPosition">>();
const curve = computed(() => getSimpleBezierPath(props));
// 每段流光占 100 个路径单位。密度翻倍时周期减半，光点移动速度不变。
const pathLength = computed(() => generalSettings.value.canvasEdgeDensity * 100);

function segment(length: number, start = length) {
  return {
    strokeDasharray: `${length} ${100 - length}`,
    "--flowStart": `${start}px`,
    "--flowEnd": `${start - 100}px`,
  };
}

const light = computed(() => {
  if (!generalSettings.value.canvasEdgeAnimationEnabled) return;
  const { canvasEdgeGlowStyle, canvasEdgeTrailLength: length } = generalSettings.value;
  if (canvasEdgeGlowStyle === "smooth") {
    // 亮芯和光晕的中心重合，两端柔和过渡。
    return { halo: segment(length), strokes: [segment(length * 0.54, length * 0.77)] };
  }
  // 各层共用同一前端。尾迹沿曲线由细到粗渐亮，短亮芯和光晕贴合前端。
  return {
    halo: segment(length * 0.16),
    strokes: [
      { ...segment(length), strokeWidth: 1, opacity: 0.09 },
      { ...segment(length * 0.82), strokeWidth: 1.2, opacity: 0.18 },
      { ...segment(length * 0.62), strokeWidth: 1.5, opacity: 0.32 },
      { ...segment(length * 0.43), strokeWidth: 1.9, opacity: 0.55 },
      { ...segment(length * 0.25), strokeWidth: 2.4, opacity: 0.78 },
      { ...segment(length * 0.11), strokeWidth: 3.2 },
      { ...segment(length * 0.08), strokeWidth: 1.4, stroke: "color-mix(in srgb, var(--canvasEdgeGlowColor) 40%, white)" },
    ],
  };
});
</script>

<style lang="scss" scoped>
.edgeFlow, .edgeHalo {
  fill: none;
  stroke: var(--canvasEdgeGlowColor);
  stroke-width: 2px;
  stroke-linecap: round;
  pointer-events: none;
}

.edgeHalo {
  stroke-width: calc(var(--canvasEdgeGlowSize) * 0.9 + 1px);
  filter: blur(calc(var(--canvasEdgeGlowSize) * 0.45));
  opacity: 0.68;
}

.edgeFlow {
  animation: edgeFlow var(--edgeFlowDuration) linear infinite;
  animation-delay: calc(-0.25 * var(--edgeFlowDuration));

  @media (prefers-reduced-motion: reduce) {
    animation-duration: calc(3 * var(--edgeFlowDuration));
  }
}

.edgeLight {
  pointer-events: none;
  filter: drop-shadow(0 0 1px var(--canvasEdgeGlowColor));
}

@keyframes edgeFlow {
  from { stroke-dashoffset: var(--flowStart); }
  to { stroke-dashoffset: var(--flowEnd); }
}
</style>
