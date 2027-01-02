<template>
  <dl class="mediaFileInfo">
    <div class="fileName"><dt>文件名</dt><dd>{{ fileName.slice(0, fileName.length - suffix.length) }}<span>{{ suffix }}</span></dd></div>
    <div><dt>格式</dt><dd>{{ format }}</dd></div>
    <div><dt>文件大小</dt><dd>{{ size == null ? readState(size) : formatSize(size) }}</dd></div>
    <div><dt>像素尺寸</dt><dd>{{ metadata ? `${metadata.width} × ${metadata.height}${previewSuffix}` : readState(metadata) }}</dd></div>
    <div v-if="resolutionLabel"><dt>分辨率</dt><dd>{{ resolutionLabel }}</dd></div>
    <div><dt>宽高比</dt><dd>{{ metadata ? `${aspectRatio(metadata.width, metadata.height)}${previewSuffix}` : readState(metadata) }}</dd></div>
    <div v-if="mediaType === 'image'">
      <dt>总像素</dt><dd>{{ metadata ? `${(metadata.width * metadata.height).toLocaleString(locale)} 像素${previewSuffix}` : readState(metadata) }}</dd>
    </div>
    <div v-else>
      <dt>时长</dt><dd>{{ duration == null ? readState(duration) : `${Number(duration.value.toFixed(2))} 秒${duration.preview ? '（兼容预览）' : ''}` }}</dd>
    </div>
  </dl>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, watch } from "vue";
import { locale, t, translate } from "@toonflow/i18n/vue";
import { useNode } from "@vue-flow/core";
import { useNodeFiles, type NodeMediaValue } from "@toonflow/nodes-scaffold/runtime";
import { nodeFetch } from "@toonflow/nodes-scaffold/nodeFetch";
import { acquireMediaLoad, savedMediaSize } from "../mediaThumbnail";
import { readMovieBox } from "../movieBox";
import { hasVersionConflict, isSameTrustedVersion, parseContentLength, readHead, sameBrowserFile, trustedHeaderVersion, typedMediaFile, type HeadSnapshot } from "../mediaSource";
import { getMediaMimeType, mediaMimeTypes } from "../mediaTypes";

const props = defineProps<{ mediaType: "image" | "video"; file: NodeMediaValue; src: string; detached?: boolean; playerVersion?: string | File; playerDuration?: number; playerDurationPreview?: boolean; previewSourceVersion?: string }>();
const { node } = useNode();
const { getWorkspaceFiles } = useNodeFiles();
let files: ReturnType<typeof getWorkspaceFiles> | undefined;
const size = ref<number | null>();
const snapshotVersion = ref("");
const probedDuration = ref<number | null>();
const probedDimensions = ref<{ width: number; height: number } | null>();
// 节点切换历史输出后会覆盖 node.data.mediaSize；组件按当前文件保留最后一次有效尺寸，换文件时重置。
const saved = computed<{ url: string; width: number; height: number; preview?: boolean; version?: string } | undefined>(previous => {
  const path = props.file.url;
  const retained = previous?.url === path ? previous : undefined;
  const current = props.detached ? undefined : savedMediaSize(node.data, path);
  if (!current) return retained;
  if (current.preview && current.version && current.version !== props.previewSourceVersion) return retained;
  return { url: path, ...current };
});
// 仅在兼容预览明确来自本次打开的同一文件版本时，才允许回退到兼容预览尺寸与时长。
const previewMatched = computed(() => {
  if (!props.previewSourceVersion) return false;
  if (props.src.startsWith("blob:")) return props.previewSourceVersion === props.src;
  return props.previewSourceVersion === committedHead.value?.localVersion || props.previewSourceVersion === snapshotVersion.value;
});
const metadata = computed<{ width: number; height: number; preview?: boolean } | null | undefined>(() => {
  if (probedDimensions.value) return probedDimensions.value;
  // 探测期间就记录预览尺寸，防止异步读取完成前节点已切到另一条历史结果。
  const preview = saved.value;
  if (probedDimensions.value === null && previewMatched.value && preview?.preview === true
    && (!preview.version || preview.version === props.previewSourceVersion)) return preview;
  return probedDimensions.value;
});
const duration = computed<{ value: number; preview?: boolean } | null | undefined>(() => {
  // 单文件版的 Blob 地址唯一标识节点正在播放的内容，可直接跟随播放器校正时长。
  if (props.src.startsWith("blob:") && !props.playerDurationPreview && props.playerDuration && props.playerDuration > 0 && Number.isFinite(props.playerDuration)) {
    return { value: props.playerDuration, preview: false };
  }
  if (probedDuration.value != null) return { value: probedDuration.value, preview: false };
  if (probedDuration.value === null && previewMatched.value && props.playerDurationPreview && props.playerDuration && props.playerDuration > 0 && Number.isFinite(props.playerDuration)) {
    return { value: props.playerDuration, preview: true };
  }
  return probedDuration.value;
});
const previewSuffix = computed(() => metadata.value?.preview ? translate("（兼容预览）") : "");
const fileName = computed(() => props.file.url.split(/[\\/]/).at(-1) ?? "");
// 扩展名与文件名末尾一起换行。
const suffix = computed(() => fileName.value.match(/.{1,6}\.[a-z\d]{1,8}$/iu)?.[0] ?? "");
const format = computed(() => {
  const extension = fileName.value.match(/\.([a-z\d]+)$/i)?.[1]?.toLowerCase();
  const mime = getMediaMimeType({ name: fileName.value, type: props.file.mimeType });
  return (extension && mediaMimeTypes[extension] === mime ? extension : mime?.split("/")[1])?.toUpperCase() || translate("无法读取");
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

const maxProbeAttempts = 3;
const maxDigestBytes = 100 * 1024 * 1024;
const maxContentVerifyBytes = 10 * 1024 * 1024;
const browserSnapshot = shallowRef<File>();
const committedHead = shallowRef<HeadSnapshot>();

// 对无版本存储只排除可观察到的替换。兼容预览还必须与实际内容摘要一致。
function unchangedProperties(before: HeadSnapshot, after: HeadSnapshot, snapshotSize?: number) {
  return before.ok && after.ok && !trustedHeaderVersion(before) && !trustedHeaderVersion(after)
    && before.modified === after.modified && before.etag === after.etag
    && (snapshotSize === undefined
      ? before.size !== null && before.size === after.size
      : (before.size === null || before.size === snapshotSize) && (after.size === null || after.size === snapshotSize));
}

async function readFileDigest(path: string, expectedSize: number, signal: AbortSignal) {
  try {
    const url = files?.mediaReadUrl?.(path, { digest: "true" });
    if (!url) return "";
    const response = await nodeFetch(url, { cache: "no-store", signal });
    if (!response.ok) { await response.body?.cancel(); return ""; }
    const payload = await response.json().catch(() => null) as { data?: { digest?: string; size?: number } } | null;
    if (payload?.data?.size !== expectedSize) return "";
    const digest = payload?.data?.digest?.trim() ?? "";
    return /^[a-f0-9]{64}$/i.test(digest) ? `sha256:${digest}` : "";
  } catch {
    return "";
  }
}

// 没有可靠版本号时只探测这次读取的字节，避免路径在两次检查之间被换走又恢复。
async function readSnapshot(path: string, signal: AbortSignal) {
  try {
    const url = files?.mediaReadUrl?.(path, { digest: "content" });
    if (!url) return;
    const response = await nodeFetch(url, { cache: "no-store", signal });
    const digest = response.headers.get("x-toonflow-source-digest") ?? "";
    if (!response.ok || !/^[a-f0-9]{64}$/i.test(digest)) {
      await response.body?.cancel();
      return;
    }
    const bytes = await response.arrayBuffer();
    return { blob: new Blob([bytes], { type: props.file.mimeType }), version: "sha256:" + digest };
  } catch {
    return;
  }
}

function probeVideo(probeSrc: string, signal: AbortSignal, indexOnly = false) {
  return new Promise<{ dimensions: { width: number; height: number } | null; duration: number | null }>(resolve => {
    const slot = acquireMediaLoad();
    const video = document.createElement("video");
    const inner = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let metadataLoaded = false;
    let settled = false;
    let dimensions: { width: number; height: number } | null = null;
    let durationValue: number | null = null;

    function finish() {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      inner.abort();
      slot.release();
      if (video.hasAttribute("src")) {
        video.removeAttribute("src");
        video.load();
      }
      resolve({ dimensions, duration: durationValue });
    }

    function readVideo(event: Event) {
      if (event.type === "loadedmetadata") metadataLoaded = true;
      if (video.videoWidth && video.videoHeight) dimensions = { width: video.videoWidth, height: video.videoHeight };
      if (Number.isFinite(video.duration) && video.duration > 0) durationValue = video.duration;
      if (indexOnly && metadataLoaded && !durationValue) { finish(); return; }
      // 录制的 WebM 可能没有头部时长。只在独立的详情探测器上定位到末尾，等待 durationchange。
      if (event.type === "loadedmetadata" && !durationValue && /\.webm$/i.test(props.file.url)) {
        video.currentTime = Number.MAX_SAFE_INTEGER;
      }
      if (durationValue && (dimensions || (metadataLoaded && (!video.videoWidth || !video.videoHeight)))) finish();
    }

    if (signal.aborted) { finish(); return; }
    signal.addEventListener("abort", finish, { once: true });
    void slot.granted.then(() => {
      if (settled || signal.aborted) { finish(); return; }
      // 独立索引不含媒体分片，浏览器无法从后续帧补齐时长。
      timer = setTimeout(finish, indexOnly ? 1500 : 15000);
      video.preload = "metadata";
      video.addEventListener("loadedmetadata", readVideo, { signal: inner.signal });
      video.addEventListener("durationchange", readVideo, { signal: inner.signal });
      video.addEventListener("error", finish, { signal: inner.signal });
      video.src = probeSrc;
    });
  });
}

function commitResult(nextSize: number | null, nextDimensions: { width: number; height: number } | null, nextDuration: number | null, nextVersion: string, head?: HeadSnapshot) {
  committedHead.value = head;
  snapshotVersion.value = nextVersion;
  size.value = nextSize;
  probedDimensions.value = nextDimensions;
  probedDuration.value = nextDuration;
}

watch([() => props.file.url, () => props.src], async ([path, src], _previous, onCleanup) => {
  const controller = new AbortController();
  const { signal } = controller;
  // ACT: 网络读取、排队和解码合计最多等 30 秒，慢存储可关闭后重新打开。
  const timer = setTimeout(() => {
    controller.abort();
    commitResult(null, null, null, "");
  }, 30000);
  onCleanup(() => { clearTimeout(timer); controller.abort(); });
  try {
    await probeFile(path, src, signal);
  } finally {
    clearTimeout(timer);
  }
}, { immediate: true });

async function probeFile(path: string, src: string, signal: AbortSignal) {

  committedHead.value = undefined;
  browserSnapshot.value = undefined;
  snapshotVersion.value = "";
  if (!src) {
    commitResult(null, null, null, "");
    return;
  }

  size.value = undefined;
  probedDimensions.value = undefined;
  probedDuration.value = props.mediaType === "video" ? undefined : null;

  const blobUrl = src.startsWith("blob:");
  files = blobUrl ? undefined : getWorkspaceFiles();
  const mediaSnapshot = files?.mediaSnapshot;
  if (blobUrl || mediaSnapshot) {
    let objectUrl: string | undefined;
    try {
      let blobSize: number | null;
      if (blobUrl) {
        // 单文件版的地址已绑定节点当前显示的内容，读取长度后立即取消本地流。
        const response = await nodeFetch(src, { signal });
        blobSize = response.ok ? parseContentLength(response.headers) : null;
        await response.body?.cancel();
      } else {
        const file = await mediaSnapshot!(path, signal);
        if (signal.aborted) return;
        browserSnapshot.value = file;
        objectUrl = URL.createObjectURL(typedMediaFile(file, props.file.mimeType));
        blobSize = file.size;
      }
      const result = await measure(objectUrl ?? src, signal);
      if (!signal.aborted) commitResult(blobSize, result.dimensions, result.duration, blobUrl ? src : "");
    } catch {
      if (!signal.aborted) commitResult(null, null, null, "");
    } finally {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
    return;
  }

  if (!files) return;
  let cachedHead: HeadSnapshot | undefined;
  let retriedSameVersion = false;
  for (let attempt = 0; attempt < maxProbeAttempts; attempt++) {
    const before = cachedHead ?? await readHead(src, signal);
    cachedHead = undefined;
    if (signal.aborted) return;
    if (!before.ok) break;

    let snapshot: Awaited<ReturnType<typeof readSnapshot>>;
    let movie: Blob | undefined;
    const version = trustedHeaderVersion(before);
    const source = version ? files.mediaReadUrl?.(path, { version }) ?? src : src;
    if (!version && before.size !== null && before.size > maxContentVerifyBytes
      && props.mediaType === "video" && /\.(mp4|m4v|mov)$/i.test(path)) {
      const probeUrl = files.mediaReadUrl?.(path, { probe: true });
      if (probeUrl) movie = await readMovieBox(probeUrl, before, signal).catch(() => undefined);
    } else if (!version && (before.size === null || before.size <= maxContentVerifyBytes)) {
      // 代理可能省略 HEAD 长度。宿主会在读取前及读取中限制快照最多 10 MiB。
      snapshot = await readSnapshot(path, signal);
    }
    if (signal.aborted) return;
    if (!version && !snapshot && !movie) {
      const dimensions = props.mediaType === "image" && before.size && before.size > maxContentVerifyBytes
        ? await files.imageSize?.(path, true, signal).catch(() => null) : null;
      if (signal.aborted) return;
      const after = dimensions ? await readHead(src, signal) : before;
      if (signal.aborted) return;
      if (dimensions && (hasVersionConflict(before, dimensions.modified, dimensions.etag) || !unchangedProperties(before, after, dimensions.totalSize))) {
        cachedHead = after;
        continue;
      }
      commitResult(after.size, dimensions ?? null, null, "", after);
      return;
    }
    const blob = movie ?? snapshot?.blob;
    const probeSrc = blob ? URL.createObjectURL(blob) : source;
    let measured: Awaited<ReturnType<typeof probeVideo>>;
    try {
      measured = movie ? await probeVideo(probeSrc, signal, true) : await measure(probeSrc, signal, before.localVersion ? path : undefined);
    } finally {
      if (blob) URL.revokeObjectURL(probeSrc);
    }
    if (signal.aborted) return;
    const after = await readHead(src, signal);
    if (signal.aborted) return;
    if (isSameTrustedVersion(before, after)) {
      // 两次 HEAD 之间若发生 A → B → A，锁定版本的 GET 会被拒绝。重新读取一次已恢复的原片。
      if (before.strongVersion && !measured.dimensions && !measured.duration && !retriedSameVersion && attempt + 1 < maxProbeAttempts) {
        retriedSameVersion = true;
        cachedHead = after;
        continue;
      }
      commitResult(after.size, measured.dimensions, measured.duration, after.strongVersion, after);
      return;
    }
    // 无强版本时，尺寸和时长来自同一份内容或同一个完整索引。分段未声明总长时保留属性查询值。
    // 前后检查仅用于发现读取期间的变化，不能据此复用上次的结果或匹配兼容预览。
    if (snapshot && unchangedProperties(before, after, snapshot.blob.size)) {
      commitResult(snapshot.blob.size, measured.dimensions, measured.duration, snapshot.version, after);
      return;
    }
    if (movie && unchangedProperties(before, after)) {
      commitResult(after.size, measured.dimensions, measured.duration, "", after);
      return;
    }
    if (after.ok) cachedHead = after;
  }
  if (!signal.aborted) commitResult(cachedHead?.size ?? null, null, null, "");
}

// 时长变化与文件探测可以任意顺序到达。核对的是实际播放版本和详情版本，
// 不依赖相邻两次时长的数值，也不让已取消的校正覆盖更新的值。
watch([() => props.playerVersion, () => props.playerDuration, () => props.playerDurationPreview,
  () => props.detached, committedHead, browserSnapshot, probedDuration],
async ([version, value, preview, detached, head, file, measured], _previous, onCleanup) => {
  if (!version || !value || !Number.isFinite(value) || value <= 0 || preview || detached || measured === undefined || measured === value) return;
  if (typeof version === "string") {
    if (head && trustedHeaderVersion(head) === version) probedDuration.value = value;
    return;
  }
  if (!file) return;
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  if (await sameBrowserFile(version, file, controller.signal) && !controller.signal.aborted) probedDuration.value = value;
});

// 兼容预览和原片探测可按任意顺序完成，两者就绪后统一核对转码使用的实际内容。
watch([() => props.previewSourceVersion, committedHead, browserSnapshot, probedDimensions, probedDuration], async ([expected, head, file], _previous, onCleanup) => {
  const src = props.src;
  if (!expected?.startsWith("sha256:") || snapshotVersion.value || !src || src.startsWith("blob:")) return;
  if (probedDimensions.value !== null && (props.mediaType !== "video" || probedDuration.value !== null)) return;
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  if (file) {
    if (file.size > maxDigestBytes || !crypto.subtle) return;
    try {
      const bytes = await file.arrayBuffer();
      if (controller.signal.aborted) return;
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      if (!controller.signal.aborted) snapshotVersion.value = "sha256:" + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    } catch { /* 文件在读取时已被替换，保留原片探测结果。 */ }
    return;
  }
  if (!head || head.size === null || head.size > maxDigestBytes) return;
  // 弱版本的索引与随后按路径取得的摘要可能分属两份等长文件，不能拼接各自的字段。
  if (!trustedHeaderVersion(head) && (probedDimensions.value || probedDuration.value)) return;
  const digest = await readFileDigest(props.file.url, head.size, controller.signal);
  if (controller.signal.aborted || !digest) return;
  const after = await readHead(src, controller.signal);
  if (controller.signal.aborted || committedHead.value !== head) return;
  if (!isSameTrustedVersion(head, after) && !unchangedProperties(head, after)) return;
  snapshotVersion.value = digest;
});

async function measure(src: string, signal: AbortSignal, localPath?: string) {
  if (props.mediaType === "video") return probeVideo(src, signal);
  // 仅本机文件先用宿主读文件头。挂载存储和浏览器快照直接解码已锁定版本的原图。
  const size = localPath ? await files?.imageSize?.(localPath, false, signal).catch(() => null) : null;
  if (size && size.width > 0 && size.height > 0) return { dimensions: size, duration: null };
  return { dimensions: await decodeImage(src, signal), duration: null };
}

async function decodeImage(src: string, signal: AbortSignal) {
  if (signal.aborted) return null;
  const image = new Image();
  const clearImage = () => image.removeAttribute("src");
  signal.addEventListener("abort", clearImage, { once: true });
  image.src = src;
  try {
    await image.decode();
    return !signal.aborted && image.naturalWidth > 0 && image.naturalHeight > 0
      ? { width: image.naturalWidth, height: image.naturalHeight }
      : null;
  } catch {
    return null;
  } finally {
    signal.removeEventListener("abort", clearImage);
    if (!signal.aborted) clearImage();
  }
}

function readState(value: unknown) {
  return value === undefined ? translate("读取中…") : translate("无法读取");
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
    if (exact !== `${horizontal}:${vertical}` && difference <= height * horizontal * 0.005) return t`${exact}（约 ${horizontal}:${vertical}）`;
  }
  return exact;
}

function formatSize(bytes: number) {
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(2)} KB`;
  return t`${bytes} 字节`;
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
