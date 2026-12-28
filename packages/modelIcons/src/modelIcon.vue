<template>
  <img
    class="modelIcon"
    loading="lazy"
    :src="iconSrc"
    :style="customSrc ? imageStyle(size, backgroundColor) : undefined"
    :width="size"
    :height="size"
    :alt="model || translate('未知模型')"
    @load="onLoad"
    @error="failedSrc = src ?? ''" />
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import { computed, ref, watch } from "vue";
import { getModelIcon } from "./getModelIcon";
import { imageBackground, imageStyle } from "./iconBackground";

// src：供应商给模型配的图标（云端地址或 base64），优先使用；加载失败时退回按模型名识别的图标。
const props = withDefaults(defineProps<{ model: string; size?: number; src?: string }>(), { size: 16 });
const failedSrc = ref("");
const customSrc = computed(() => props.src && props.src !== failedSrc.value ? props.src : "");
const iconSrc = computed(() => customSrc.value || getModelIcon(props.model).src);
const backgroundColor = ref<string>();
watch(customSrc, () => { backgroundColor.value = undefined; });

function onLoad(event: Event) {
  if (customSrc.value) backgroundColor.value = imageBackground(event.target as HTMLImageElement);
}
</script>

<style scoped>
.modelIcon {
  box-sizing: border-box;
  display: inline-block;
  flex-shrink: 0;
  vertical-align: middle;
  object-fit: contain;
}
</style>
