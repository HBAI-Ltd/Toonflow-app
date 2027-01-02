<template>
  <section class="dvChartCard">
    <div class="dvChartHead">
      <h3>{{ title }}</h3>
      <span v-if="hint" class="dvChartHint">{{ hint }}</span>
    </div>
    <div v-if="empty" class="dvChartEmpty">{{ emptyText || "暂无数据" }}</div>
    <div v-else ref="chartElement" class="dvChartCanvas" :style="{ height: `${height ?? 240}px` }" />
  </section>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { init, use, type EChartsType } from "echarts/core";
import { BarChart, LineChart, PieChart } from "echarts/charts";
import { AriaComponent, GridComponent, LegendComponent, TooltipComponent } from "echarts/components";
import { SVGRenderer } from "echarts/renderers";
import type { EChartsOption } from "echarts";

use([BarChart, LineChart, PieChart, AriaComponent, GridComponent, LegendComponent, TooltipComponent, SVGRenderer]);

const props = defineProps<{
  title: string;
  option: EChartsOption;
  hint?: string;
  emptyText?: string;
  empty?: boolean;
  height?: number;
}>();

const chartElement = ref<HTMLElement>();
let chart: EChartsType | undefined;
let resizeObserver: ResizeObserver | undefined;

function renderChart() {
  if (props.empty || !chartElement.value) return;
  if (!chartElement.value.clientWidth) return;
  chart ??= init(chartElement.value, undefined, { renderer: "svg" });
  chart.setOption({ animation: false, ...props.option }, true);
}

function disposeChart() {
  resizeObserver?.disconnect();
  resizeObserver = undefined;
  chart?.dispose();
  chart = undefined;
}

watch(() => [props.option, props.empty] as const, () => {
  if (props.empty) {
    chart?.clear();
    return;
  }
  void nextTick(renderChart);
}, { deep: true });

watch(() => props.empty, empty => {
  if (empty) {
    disposeChart();
    return;
  }
  void nextTick(() => {
    if (!chartElement.value) return;
    resizeObserver = new ResizeObserver(() => chart?.resize());
    resizeObserver.observe(chartElement.value);
    renderChart();
  });
});

onMounted(() => {
  if (props.empty || !chartElement.value) return;
  resizeObserver = new ResizeObserver(() => chart?.resize());
  resizeObserver.observe(chartElement.value);
  void nextTick(renderChart);
});

onBeforeUnmount(disposeChart);
</script>

<style scoped lang="scss">
.dvChartCard {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;
  min-width: 0;

  .dvChartHead {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 8px;

    h3 { margin: 0; font-size: 14px; }
    .dvChartHint { font-size: 11px; color: var(--el-text-color-secondary); }
  }

  .dvChartCanvas { width: 100%; min-width: 0; }

  .dvChartEmpty {
    height: 180px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 12px;
    color: var(--el-text-color-secondary);
    background: var(--el-fill-color-lighter);
    border-radius: 8px;
  }
}
</style>
