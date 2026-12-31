<template>
  <dl class="mediaFileInfo">
    <div class="fileName"><dt>文件名</dt><dd>{{ fileName.slice(0, fileName.length - suffix.length) }}<span>{{ suffix }}</span></dd></div>
    <div><dt>格式</dt><dd>{{ format }}</dd></div>
    <div><dt>文件大小</dt><dd>{{ size == null ? readState(size) : formatSize(size) }}</dd></div>
    <div><dt>像素尺寸</dt><dd>{{ metadata ? `${metadata.width} × ${metadata.height}${previewSuffix}` : readState(metadata) }}</dd></div>
    <div v-if="resolutionLabel"><dt>分辨率</dt><dd>{{ resolutionLabel }}</dd></div>
    <div><dt>宽高比</dt><dd>{{ metadata ? `${aspectRatio(metadata.width, metadata.height)}${previewSuffix}` : readState(metadata) }}</dd></div>
    <div v-if="mediaType === 'image'">
      <dt>总像素</dt><dd>{{ metadata ? `${(metadata.width * metadata.height).toLocaleString('zh-CN')} 像素${previewSuffix}` : readState(metadata) }}</dd>
    </div>
    <div v-else>
      <dt>时长</dt><dd>{{ duration == null ? readState(duration) : `${Number(duration.value.toFixed(2))} 秒${duration.preview ? '（兼容预览）' : ''}` }}</dd>
    </div>
  </dl>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useNode } from "@vue-flow/core";
import { useNodeFiles, type NodeMediaValue } from "@toonflow/nodes-scaffold/runtime";
import { nodeFetch } from "@toonflow/nodes-scaffold/nodeFetch";
import { acquireMediaLoad, savedMediaSize } from "../mediaThumbnail";
import { mediaVersionFromHeaders } from "../mediaPreview";
import { getMediaMimeType, mediaMimeTypes } from "../mediaTypes";

const props = defineProps<{ mediaType: "image" | "video"; file: NodeMediaValue; src: string; detached?: boolean; playerDuration?: number; playerDurationPreview?: boolean; previewSourceVersion?: string }>();
const { node } = useNode();
const { getWorkspaceFiles } = useNodeFiles();
const size = ref<number | null>();
const snapshotVersion = ref("");
const probedDuration = ref<number | null>();
const probedDimensions = ref<{ width: number; height: number } | null>();
// 节点切换历史输出后会覆盖 node.data.mediaSize；组件按当前文件保留最后一次有效尺寸，换文件时重置。
const saved = computed<{ url: string; width: number; height: number; preview?: boolean } | undefined>(previous => {
  const path = props.file.url;
  const retained = previous?.url === path ? previous : undefined;
  const current = props.detached ? undefined : savedMediaSize(node.data, path);
  if (!current) return retained;
  if (retained?.preview === false && current.preview !== false) return retained;
  return { url: path, ...current };
});
// 仅在兼容预览明确来自本次打开的同一文件版本时，才允许回退到兼容预览尺寸与时长。
const previewMatched = computed(() => {
  if (!props.previewSourceVersion) return false;
  if (props.src.startsWith("blob:")) return props.previewSourceVersion === props.src;
  return !!snapshotVersion.value && props.previewSourceVersion === snapshotVersion.value;
});
const metadata = computed<{ width: number; height: number; preview?: boolean } | null | undefined>(() => {
  if (probedDimensions.value) return probedDimensions.value;
  // 探测期间就记录预览尺寸，防止异步读取完成前节点已切到另一条历史结果。
  const preview = saved.value;
  if (probedDimensions.value === null && previewMatched.value && preview?.preview === true) return preview;
  return probedDimensions.value;
});
const duration = computed<{ value: number; preview?: boolean } | null | undefined>(() => {
  if (probedDuration.value != null) return { value: probedDuration.value, preview: false };
  if (probedDuration.value === null && previewMatched.value && props.playerDurationPreview && props.playerDuration && props.playerDuration > 0 && Number.isFinite(props.playerDuration)) {
    return { value: props.playerDuration, preview: true };
  }
  return probedDuration.value;
});
const previewSuffix = computed(() => metadata.value?.preview ? "（兼容预览）" : "");
const fileName = computed(() => props.file.url.split(/[\\/]/).at(-1) ?? "");
// 扩展名与文件名末尾一起换行。
const suffix = computed(() => fileName.value.match(/.{1,6}\.[a-z\d]{1,8}$/iu)?.[0] ?? "");
const format = computed(() => {
  const extension = fileName.value.match(/\.([a-z\d]+)$/i)?.[1]?.toLowerCase();
  const mime = getMediaMimeType({ name: fileName.value, type: props.file.mimeType });
  return (extension && mediaMimeTypes[extension] === mime ? extension : mime?.split("/")[1])?.toUpperCase() || "无法读取";
});
const resolutionTiers: Record<string, string> = {
  "426x240": "240p", "640x360": "360p", "854x480": "480p", "1280x720": "720p", "1920x1080": "1080p",
  "2048x1080": "2K", "2560x1440": "1440p", "3840x2160": "4K", "4096x2160": "4K", "7680x4320": "8K", "8192x4320": "8K",
};
const resolutionLabel = computed(() => {
  if (!metadata.value || metadata.value.preview) return;
  const { width, height } = metadata.value;
  return resolutionTiers[`${Math.max(width, height)}x${Math.min(width, height)}`];
});

function withVersion(src: string, version: string) {
  if (src.startsWith("blob:")) return src;
  try {
    const url = new URL(src, document.baseURI);
    // 给工作区读接口附带当前文件版本，绕开暂停播放器持有的旧媒体缓存，同时相同版本仍可复用协商缓存。
    if (url.pathname === "/api/workspaces/files/read") url.searchParams.set("_", version || String(Date.now()));
    return url.href;
  } catch {
    return src;
  }
}

watch([() => props.file.url, () => props.src], async ([path, src], _previous, onCleanup) => {
  const controller = new AbortController();
  const { signal } = controller;
  onCleanup(() => controller.abort());

  snapshotVersion.value = "";
  if (!src) {
    size.value = null;
    probedDimensions.value = null;
    probedDuration.value = null;
    return;
  }

  size.value = undefined;
  probedDimensions.value = undefined;
  probedDuration.value = props.mediaType === "video" ? undefined : null;

  const isBlob = src.startsWith("blob:");
  let version = isBlob ? src : "";
  try {
    // blob 地址只支持 GET，读取长度后立即取消本地流。工作区地址用 HEAD 核对当前文件大小与版本。
    const response = await nodeFetch(src, isBlob ? { method: "GET", signal } : { method: "HEAD", cache: "no-cache", signal });
    const length = response.headers.get("content-length");
    if (!isBlob && response.ok) version = mediaVersionFromHeaders(response.headers);
    await response.body?.cancel();
    if (signal.aborted) return;
    const bytes = Number(length);
    size.value = response.ok && length?.trim() && Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : null;
  } catch {
    if (signal.aborted) return;
    size.value = null;
  }
  snapshotVersion.value = version;

  if (props.mediaType === "image") {
    await readImageSize(path, src, signal);
    return;
  }

  const probeSrc = withVersion(src, version);
  const slot = acquireMediaLoad();
  const video = document.createElement("video");
  let timer: ReturnType<typeof setTimeout>;
  let metadataLoaded = false;
  function release() {
    clearTimeout(timer);
    slot.release();
    if (video.hasAttribute("src")) {
      video.removeAttribute("src");
      video.load();
    }
  }
  signal.addEventListener("abort", release, { once: true });
  function finish() {
    probedDimensions.value ??= null;
    probedDuration.value ??= null;
    controller.abort();
  }
  function readVideo(event: Event) {
    if (event.type === "loadedmetadata") metadataLoaded = true;
    if (video.videoWidth && video.videoHeight) probedDimensions.value = { width: video.videoWidth, height: video.videoHeight };
    if (Number.isFinite(video.duration) && video.duration > 0) probedDuration.value = video.duration;
    if (probedDuration.value && (probedDimensions.value || (metadataLoaded && (!video.videoWidth || !video.videoHeight)))) finish();
  }
  void slot.granted.then(() => {
    if (signal.aborted) return;
    timer = setTimeout(finish, 15000);
    video.preload = "metadata";
    video.addEventListener("loadedmetadata", readVideo, { signal });
    video.addEventListener("durationchange", readVideo, { signal });
    video.addEventListener("error", finish, { signal });
    video.src = probeSrc;
  });
}, { immediate: true });

async function readImageSize(path: string, src: string, signal: AbortSignal) {
  // 单文件等 blob 地址本身固定了文件快照，直接从同一个 blob 解码尺寸，避免再按路径读到磁盘上的新文件。
  if (src.startsWith("blob:")) {
    const image = new Image();
    const clearImage = () => image.removeAttribute("src");
    signal.addEventListener("abort", clearImage, { once: true });
    image.src = src;
    try {
      await image.decode();
      if (!signal.aborted) probedDimensions.value = image.naturalWidth > 0 && image.naturalHeight > 0
        ? { width: image.naturalWidth, height: image.naturalHeight }
        : null;
    } catch {
      if (!signal.aborted) probedDimensions.value = null;
    } finally {
      signal.removeEventListener("abort", clearImage);
      if (!signal.aborted) clearImage();
    }
    return;
  }
  try {
    const result = await getWorkspaceFiles().imageSize?.(path);
    if (signal.aborted) return;
    probedDimensions.value = result && result.width > 0 && result.height > 0 ? result : null;
  } catch {
    if (!signal.aborted) probedDimensions.value = null;
  }
}

function readState(value: unknown) {
  return value === undefined ? "读取中…" : "无法读取";
}

const commonRatios = [[1, 1], [5, 4], [4, 3], [3, 2], [16, 10], [16, 9], [2, 1], [21, 9], [3, 1], [32, 9], [4, 1]] as const;

function aspectRatio(width: number, height: number) {
  let divisor = width;
  let remainder = height;
  while (remainder) [divisor, remainder] = [remainder, divisor % remainder];
  const exact = `${width / divisor}:${height / divisor}`;
  const portrait = width < height;
  for (const [long, short] of commonRatios) {
    const horizontal = portrait ? short : long;
    const vertical = portrait ? long : short;
    const difference = Math.abs(width * vertical - height * horizontal);
    if (exact !== `${horizontal}:${vertical}` && difference <= height * horizontal * 0.005) return `${exact}（约 ${horizontal}:${vertical}）`;
  }
  return exact;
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
