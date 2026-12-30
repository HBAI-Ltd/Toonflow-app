<template>
  <path v-edge-flow="light?.halo.start" class="edgeHalo" :class="{ softStroke: light && generalSettings.canvasEdgeGlowSize === 1 }"
    :d="curve[0]" :pathLength="pathLength" :style="light?.halo.style" aria-hidden="true" />
  <base-edge v-bind="$attrs" :path="curve[0]" :labelX="curve[1]" :labelY="curve[2]" />
  <path v-for="(stroke, index) in light?.strokes" :key="index" v-edge-flow="stroke.start" class="edgeFlow"
    :d="curve[0]" :pathLength="pathLength" :style="stroke.style" aria-hidden="true" />
</template>

<script setup lang="ts">
import { computed, type CSSProperties } from "vue";
import { BaseEdge, getSimpleBezierPath, type EdgeProps } from "@vue-flow/core";
import { generalSettings } from "@/stores/settings";
import vEdgeFlow from "../edgeFlow";

defineOptions({ inheritAttrs: false });
const props = defineProps<Pick<EdgeProps, "sourceX" | "sourceY" | "targetX" | "targetY" | "sourcePosition" | "targetPosition"> & { compact: boolean }>();
const curve = computed(() => getSimpleBezierPath(props));
// 每段流光占 100 个路径单位。密度翻倍时周期减半，光点移动速度不变。
const pathLength = computed(() => generalSettings.value.canvasEdgeDensity * 100);

function segment(length: number, style?: CSSProperties, start = length) {
  return { start, style: { strokeDasharray: `${length} ${100 - length}`, ...style } };
}

const light = computed(() => {
  if (!generalSettings.value.canvasEdgeAnimationEnabled) return;
  const { canvasEdgeGlowStyle, canvasEdgeTrailLength: length } = generalSettings.value;
  if (canvasEdgeGlowStyle === "smooth") {
    // 亮芯和光晕的中心重合，两端柔和过渡。
    return { halo: segment(length), strokes: [segment(length * 0.54, undefined, length * 0.77)] };
  }
  // 各层共用同一前端。缩小时加宽、提亮保留下来的描边，补偿尾迹叠色的减少。
  const stroke = (ratio: number, strokeWidth: number, strokeOpacity = 1) =>
    segment(length * ratio, { strokeWidth, strokeOpacity });
  const tail = props.compact
    ? [stroke(1, 1.6, 0.32), stroke(0.48, 3.2, 0.88)]
    : [stroke(1, 1.2, 0.16), stroke(0.7, 1.6, 0.4), stroke(0.43, 2.1, 0.68), stroke(0.25, 2.6, 0.85), stroke(0.11, 3.2)];
  const core = segment(length * 0.08, {
    strokeWidth: props.compact ? 2.4 : 1.4, stroke: "color-mix(in srgb, var(--canvasEdgeGlowColor) 40%, white)",
  });
  return { halo: segment(length * 0.16), strokes: [...tail, core] };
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
  stroke-opacity: 0.68;

  // 最小动态光晕用半透明宽描边替代模糊和投影，避免逐帧处理整条曲线的包围盒。
  &.softStroke {
    stroke-width: 4.4px;
    stroke-opacity: 0.28;
    filter: none;
  }
}
</style>
