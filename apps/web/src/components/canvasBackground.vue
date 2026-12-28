<template>
  <div class="vue-flow__container" :style="{ backgroundColor: generalSettings[fields.background] }" aria-hidden="true">
    <background v-if="pattern !== 'none'"
      :gap="gap"
      :variant="pattern"
      :color="generalSettings[fields.color]"
      :size="canvas?.size ?? (theme === 'light' ? 2 : 1)"
      :offset="pattern === 'lines' ? gap / 2 : 0"
      :lineWidth="(canvas?.size ?? 1) * Math.min(1, viewport.zoom)" />
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { Background } from "@vue-flow/background";
import { useVueFlow } from "@vue-flow/core";
import { resolveTheme } from "@/lib/appearance";
import { canvasBackgroundFields, generalSettings, uiSettings } from "@/stores/settings";

// 网格线经过单元格中心，偏移半格对齐原点。主题只改显示间距，不改变节点的吸附步长。
const { viewport } = useVueFlow();
const theme = computed(() => resolveTheme(uiSettings.value.theme));
const fields = computed(() => canvasBackgroundFields[theme.value]);
const canvas = computed(() => uiSettings.value.themeFile?.[theme.value].canvas);
const gap = computed(() => canvas.value?.gap ?? 16);
const pattern = computed(() => generalSettings.value[fields.value.pattern]);
</script>
