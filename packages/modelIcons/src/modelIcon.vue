<template>
  <img class="modelIcon" :class="{ monochrome: icon.monochrome }" :src="icon.src" :width="size" :height="size" :alt="model || translate('未知模型')" @error="failedSrc = src ?? ''" />
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import { computed, ref } from "vue";
import { getModelIcon } from "./getModelIcon";

// src：供应商给模型配的图标（云端地址或 base64），优先使用；加载失败时退回按模型名识别的图标。
const props = withDefaults(defineProps<{ model: string; size?: number; src?: string }>(), { size: 16 });
const failedSrc = ref("");
const icon = computed(() => props.src && props.src !== failedSrc.value ? { src: props.src, monochrome: false } : getModelIcon(props.model));
</script>

<style scoped>
.modelIcon {
  display: inline-block;
  flex-shrink: 0;
  vertical-align: middle;
  object-fit: contain;

}

.dark .modelIcon.monochrome {
  filter: invert(1);
}
</style>
