<template>
  <dl class="mediaFileInfo">
    <div class="fileName"><dt>文件名</dt><dd>{{ fileName.slice(0, fileName.length - suffix.length) }}<span>{{ suffix }}</span></dd></div>
    <div><dt>格式</dt><dd>{{ format }}</dd></div>
    <div><dt>文件大小</dt><dd>{{ size == null ? readState(size) : formatSize(size) }}</dd></div>
    <div><dt>像素尺寸</dt><dd>{{ metadata ? `${metadata.width} × ${metadata.height}` : readState(metadata) }}</dd></div>
    <div><dt>分辨率</dt><dd>{{ resolutionLabel }}</dd></div>
    <div><dt>宽高比</dt><dd>{{ metadata ? aspectRatio(metadata.width, metadata.height) : readState(metadata) }}</dd></div>
    <div v-if="mediaType === 'image'">
      <dt>总像素</dt><dd>{{ metadata ? `${(metadata.width * metadata.height).toLocaleString('zh-CN')} 像素` : readState(metadata) }}</dd>
    </div>
    <div v-else>
      <dt>时长</dt><dd>{{ metadata?.duration === undefined ? readState(metadata) : `${Number(metadata.duration.toFixed(2))} 秒` }}</dd>
    </div>
  </dl>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { NodeMediaValue } from "@toonflow/nodes-scaffold/values";
import { getMediaMimeType, mediaMimeTypes } from "../mediaTypes";

const props = defineProps<{ mediaType: "image" | "video"; file: NodeMediaValue; src: string }>();
const size = ref<number | null>();
const metadata = ref<{ width: number; height: number; duration?: number } | null>();
const fileName = computed(() => props.file.url.split(/[\\/]/).at(-1) ?? "");
// 扩展名与文件名末尾一起换行。
const suffix = computed(() => fileName.value.match(/.{1,6}\.[a-z\d]{1,8}$/iu)?.[0] ?? "");
const format = computed(() => {
  const extension = fileName.value.match(/\.([a-z\d]+)$/i)?.[1]?.toLowerCase();
  const mime = getMediaMimeType({ name: fileName.value, type: props.file.mimeType });
  return (extension && mediaMimeTypes[extension] === mime ? extension : mime?.split("/")[1])?.toUpperCase() || "无法读取";
});
const resolutionTiers = [
  [426, "240p"], [640, "360p"], [854, "480p"], [1280, "720p"], [1920, "1080p"],
  [2048, "2K"], [2560, "2K"], [3840, "4K"], [4096, "4K"], [7680, "8K"], [8192, "8K"],
] as const;
const resolutionLabel = computed(() => {
  if (!metadata.value) return readState(metadata.value);
  const { width, height } = metadata.value;
  // 按长边估算档位，横竖互换不影响结果；实际尺寸仍单独展示。
  const longSide = Math.max(width, height);
  const [pixels, label] = resolutionTiers.reduce((closest, tier) => Math.abs(tier[0] - longSide) < Math.abs(closest[0] - longSide) ? tier : closest);
  return longSide === pixels ? label : `约 ${label}`;
});

watch([() => props.file.url, () => props.src], ([_url, src], _previous, onCleanup) => {
  size.value = src ? undefined : null;
  metadata.value = src ? undefined : null;
  if (!src) return;
  const controller = new AbortController();
  const { signal } = controller;
  // 原文件已经在本地对象 URL 中；优先从响应头取大小，无需复制视频内容。
  void fetch(src, { signal }).then(async response => {
    if (!response.ok) throw new Error("文件读取失败");
    const length = response.headers.get("content-length");
    const bytes = length === null ? (await response.blob()).size : Number(length);
    if (length !== null) await response.body?.cancel();
    if (!signal.aborted) size.value = Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : null;
  }).catch(() => { if (!signal.aborted) size.value = null; });

  // ACT: 只读取浏览器可解码的尺寸与时长，解码失败仍展示文件名、格式和大小。
  const media = props.mediaType === "image" ? new Image() : document.createElement("video");
  function release() {
    if (!media.hasAttribute("src")) return;
    media.removeAttribute("src");
    if (media instanceof HTMLVideoElement) media.load();
  }
  onCleanup(() => { controller.abort(); release(); });
  if (media instanceof HTMLVideoElement) media.preload = "metadata";
  media.addEventListener(media instanceof HTMLVideoElement ? "loadedmetadata" : "load", () => {
    const { width, height, duration } = media instanceof HTMLVideoElement
      ? { width: media.videoWidth, height: media.videoHeight, duration: media.duration }
      : { width: media.naturalWidth, height: media.naturalHeight, duration: undefined };
    metadata.value = width && height ? { width, height, duration: Number.isFinite(duration) ? duration : undefined } : null;
    release();
  }, { once: true, signal });
  media.addEventListener("error", () => { metadata.value = null; release(); }, { once: true, signal });
  media.src = src;
}, { immediate: true });

function readState(value: unknown) {
  return value === undefined ? "读取中…" : "无法读取";
}

const commonRatios = [[1, 1], [5, 4], [4, 3], [3, 2], [16, 10], [16, 9], [2, 1], [21, 9], [3, 1], [32, 9], [4, 1]] as const;

function aspectRatio(width: number, height: number) {
  const portrait = width < height;
  const ratio = portrait ? height / width : width / height;
  let closest: (typeof commonRatios)[number] = commonRatios[0];
  let distance = Infinity;
  for (const candidate of commonRatios) {
    const difference = Math.abs(Math.log(ratio / (candidate[0] / candidate[1])));
    if (difference < distance) {
      closest = candidate;
      distance = difference;
    }
  }
  const [horizontal, vertical] = portrait ? [closest[1], closest[0]] : closest;
  const prefix = width * vertical === height * horizontal ? "" : "约 ";
  return `${prefix}${horizontal}:${vertical}`;
}

function formatSize(bytes: number) {
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(2)} KB`;
  return `${bytes} 字节`;
}
</script>

<style scoped lang="scss">
.mediaFileInfo {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(145px, 100%), 1fr));
  gap: 12px 20px;
  margin: 0;
  padding: 14px 16px;
  border-radius: 8px;
  background: var(--el-fill-color-light);
  font-size: 13px;
  line-height: 1.6;

  .fileName {
    grid-column: 1 / -1;
    span { white-space: nowrap; }
  }

  dt { color: var(--el-text-color-secondary); font-size: 12px; }
  dd { margin: 0; overflow-wrap: anywhere; color: var(--el-text-color-primary); user-select: text; }
}
</style>
