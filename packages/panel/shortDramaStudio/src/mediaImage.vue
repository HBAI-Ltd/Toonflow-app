<template>
  <el-image v-if="url" ref="image" :src="url" :alt="alt" :fit="fit ?? 'contain'" :previewSrcList="preview || previewOpen ? [url] : []" previewTeleported
    :role="preview ? 'button' : undefined" :tabindex="preview ? 0 : undefined" :aria-label="preview ? '预览 ' + alt : undefined"
    @keydown.enter.space.prevent="preview && image?.showPreview()" @close="emit('close')">
    <template #placeholder><assetLoading /></template>
    <template #error><span class="imageError" role="alert">图片加载失败</span></template>
  </el-image>
  <span v-else-if="error" class="imageError" role="alert" :title="error">{{ error }}</span>
  <assetLoading v-else-if="path" />
</template>

<script setup lang="ts">
import { ref, watch } from "vue";
import { ElImage } from "element-plus";
import { usePanel } from "@toonflow/panel-scaffold/runtime";
import assetLoading from "./assetLoading.vue";

const props = defineProps<{ path: string; alt: string; fit?: "cover" | "contain"; preview?: boolean; previewOpen?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const files = usePanel().files.getWorkspaceFiles();
const image = ref<InstanceType<typeof ElImage>>();
const url = ref("");
const error = ref("");

watch([image, () => props.previewOpen], ([instance, open]) => {
  if (open) instance?.showPreview();
}, { flush: "post" });

watch(() => props.path, async (path, _, onCleanup) => {
  url.value = error.value = "";
  if (!path) return;
  let current = true;
  try {
    const lease = files.acquireUrl(path);
    onCleanup(() => { current = false; lease.release(); });
    const src = await lease.url;
    if (current) url.value = src;
  } catch (cause) {
    if (current) error.value = cause instanceof Error ? cause.message : "图片读取失败";
  }
}, { immediate: true });
</script>

<style scoped lang="scss">
.el-image :deep(img:focus-visible) { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
.el-image :deep(.el-image__preview) { cursor: zoom-in; }
.imageError {
  display: -webkit-box;
  padding-inline: 8px;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
  font-size: 13px;
  line-height: 20px;
  color: var(--el-color-danger);
}
</style>
