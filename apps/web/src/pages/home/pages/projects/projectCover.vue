<template>
  <span ref="element" class="projectCover" :class="{ stacked, offscreen: stacked && !visible }" aria-hidden="true">
    <template v-if="stacked && (visible || images.length)">
      <span v-for="(image, index) in sheets" :key="index" class="sheet">
        <img v-if="image" :src="image.url" alt="" draggable="false" decoding="async" :fetchpriority="index ? 'low' : 'auto'" @error="imageFailed(image)" />
      </span>
      <svg class="folderBack" viewBox="0 0 260 134" preserveAspectRatio="none">
        <defs>
          <linearGradient :id="coverId + 'Back'" x2="1" y2="1">
            <stop stop-color="var(--folderBack)" />
            <stop offset="1" stop-color="var(--el-fill-color-light)" />
          </linearGradient>
        </defs>
        <path :d="folderPath" :fill="`url(#${coverId}Back)`" />
      </svg>
      <svg class="folderPocket" viewBox="0 0 260 134" preserveAspectRatio="none">
        <defs>
          <linearGradient :id="coverId + 'Front'" x2="0" y2="1">
            <stop stop-color="var(--folderSurface)" stop-opacity="0.82" />
            <stop offset="0.62" stop-color="var(--folderSurface)" />
          </linearGradient>
        </defs>
        <path :d="folderPath" :fill="`url(#${coverId}Front)`" stroke="currentColor" stroke-width="1" vector-effect="non-scaling-stroke" />
      </svg>
    </template>
    <img v-else-if="visible && images[0] && !images[0].failed" :src="images[0].url" alt="" draggable="false" decoding="async" @error="images[0].failed = true" />
    <icon-folder v-else-if="!stacked" :size="36" />
  </span>
</template>

<script lang="ts">
import type { Ref } from "vue";

// 直接填充前后两片轮廓，避免滚动时为每个文件夹光栅化两层 SVG 遮罩。
const folderPath = "M0 32Q0 15 17 15H108C128 15 126 0 146 0H243Q260 0 260 17V115Q260 134 241 134H19Q0 134 0 115Z";

// 首页与项目页同时挂载，只共享查到的相对路径，图片地址由各自的卡片管理。
type ImagePath = { path: string; thumbnail?: string };
const knownCovers = new Map<string, ImagePath[]>();
const covers = new WeakMap<Element, Ref<boolean>>();
// 项目页在内层滚动容器中，提前约一行读取封面。旧版 WebView 会忽略 scrollMargin。
const observer = new IntersectionObserver(entries => {
  for (const entry of entries) {
    const visible = covers.get(entry.target);
    if (visible) visible.value = entry.isIntersecting;
  }
}, { rootMargin: "200px 0px", scrollMargin: "260px 0px" });

// 每次只查一个目录，长列表中单个项目的深层查找不会一直占住队首。
const waiting = new Set<() => Promise<void>>();
let reading = 0;
function readNext() {
  if (reading >= 4) return;
  const next = waiting.values().next().value;
  if (!next) return;
  waiting.delete(next);
  reading++;
  void next().finally(() => {
    reading--;
    readNext();
  });
}
</script>

<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, useId, watch } from "vue";
import { IconFolder } from "@tabler/icons-vue";
import { isThumbnailName, thumbnailPath, thumbnailSizes } from "@toonflow/node-shared/mediaTypes";
import useWorkspaceFiles from "@/lib/workspaceFiles";

const props = defineProps<{ directory: string; stacked?: boolean }>();
const coverId = useId();
const element = ref<HTMLElement>();
const visible = ref(false);
type CoverImage = { url: string; original?: string; failed: boolean; release: () => void };
const images = ref<CoverImage[]>([]);
const sheetCount = 4;
const sheets = computed(() => {
  const loaded = images.value.filter(image => !image.failed);
  return Array.from({ length: sheetCount }, (_, index) => loaded[index]);
});
const foundPaths: ImagePath[] = [];
let directories = [""];
let index = 0;
let sharedDirectory = "";
let pending: AbortController | undefined;

async function imageFailed(image: CoverImage) {
  if (!image.original) {
    image.failed = true;
    return;
  }
  const preview = useWorkspaceFiles(props.directory).acquireUrl(image.original);
  image.original = undefined;
  image.release();
  image.release = preview.release;
  try {
    image.url = await preview.url;
  } catch {
    image.failed = true;
  }
}

function observe() {
  if (!element.value) return;
  covers.set(element.value, visible);
  observer.observe(element.value);
}

function cancel() {
  waiting.delete(readDirectory);
  pending?.abort();
  pending = undefined;
}

function reset() {
  cancel();
  if (knownCovers.get(sharedDirectory) === foundPaths) knownCovers.delete(sharedDirectory);
  sharedDirectory = "";
  foundPaths.length = 0;
  images.value.forEach(image => image.release());
  images.value = [];
  directories = [""];
  index = 0;
}

function disconnect() {
  if (element.value) {
    observer.unobserve(element.value);
    covers.delete(element.value);
  }
  visible.value = false;
  reset();
}

onMounted(observe);
onActivated(observe);
onBeforeUnmount(disconnect);
onDeactivated(disconnect);

// 文件夹离屏时暂停查找和绘制，保留已加载的 img，避免滚回时重新请求和解码。
watch([() => props.directory, () => props.stacked], reset);
watch([visible, () => props.directory, () => props.stacked], schedule);

function schedule() {
  if (!visible.value) return cancel();
  if (!props.directory || pending || index >= directories.length) return;
  waiting.add(readDirectory);
  readNext();
}

type WorkspaceFiles = ReturnType<typeof useWorkspaceFiles>;
async function findImages(files: WorkspaceFiles, path: string, count: number, signal: AbortSignal): Promise<ImagePath[]> {
  const { entries } = await files.list(path, signal);
  if (signal.aborted) return [];
  if (!path) {
    if (entries.some(entry => entry.type === "directory" && entry.path === "assets")) directories.push("assets");
    return [];
  }
  const paths: ImagePath[] = [];
  const thumbnails = new Set<string>();
  for (const entry of entries) {
    if (entry.type === "directory") {
      if (!images.value.length) directories.push(entry.path);
    } else if (isThumbnailName(entry.name)) {
      if (props.stacked) thumbnails.add(entry.path);
    } else if (paths.length < count && /\.(avif|apng|bmp|gif|ico|jpe?g|png|svg|webp)$/i.test(entry.name)) {
      paths.push({ path: entry.path });
      if (!props.stacked) break;
    }
  }
  // 只用同目录已有的缩略图，浏览项目列表不触发生成，也不写入项目。
  if (thumbnails.size) {
    for (const image of paths) {
      image.thumbnail = thumbnailSizes.map(size => thumbnailPath(image.path, size)).find(candidate => thumbnails.has(candidate));
    }
  }
  return paths;
}

async function readDirectory() {
  const controller = new AbortController();
  pending = controller;
  const directory = props.directory;
  const files = useWorkspaceFiles(directory);
  const path = directories[index]!;
  const limit = props.stacked ? sheetCount : 1;
  const hadCover = !!images.value.length;
  const loaded: CoverImage[] = [];
  try {
    const known = !path && props.stacked ? knownCovers.get(directory) : undefined;
    const paths = known ?? await findImages(files, path, limit - images.value.length, controller.signal);
    if (controller.signal.aborted) return;
    for (const { path, thumbnail } of paths) {
      // 单 HTML 版获取地址就会读取文件，缩略图不可用时才读原图。
      const preview = files.acquireUrl(thumbnail ?? path);
      const image: CoverImage = { url: "", original: thumbnail ? path : undefined, failed: false, release: preview.release };
      loaded.push(image);
      try {
        image.url = await preview.url;
      } catch {
        if (controller.signal.aborted) return;
        await imageFailed(image);
      }
      if (controller.signal.aborted) return;
    }
    // 同目录的封面一次提交，滚走取消时也不会留下半叠图片。
    if (loaded.length) images.value.push(...loaded.splice(0));
    if (props.stacked && !known) foundPaths.push(...paths);
    if (props.stacked && !hadCover && paths.length) {
      // ACT: 找到首图后最多再查三个目录，避免为了补齐背页遍历整个项目。
      directories = directories.slice(index + 1, index + sheetCount);
      index = 0;
    } else {
      index++;
    }
  } catch {
    // 项目或素材目录暂时不可用时保留当前位置，等卡片再次可见后再试。
    if (controller.signal.aborted) return;
    if (!path || path === "assets") {
      pending = undefined;
      return;
    }
    index++;
  } finally {
    loaded.forEach(image => image.release());
    if (pending === controller) {
      pending = undefined;
      if (index >= directories.length || images.value.length === limit) {
        directories = [];
        if (foundPaths.length) {
          sharedDirectory = directory;
          knownCovers.set(directory, foundPaths);
        }
      }
      schedule();
    }
  }
}
</script>

<style lang="scss" scoped>
.projectCover {
  position: relative;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 100%;
  aspect-ratio: 4 / 3;
  overflow: hidden;
  color: var(--el-text-color-secondary);

  img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    pointer-events: none;
  }

  &.stacked {
    --folderSurface: var(--el-bg-color-overlay);
    --folderBack: color-mix(in srgb, var(--el-color-primary) 10%, var(--el-fill-color));
    position: absolute;
    bottom: 8px;
    bottom: 4cqw;
    width: 92%;
    height: 154px;
    height: max(154px, 74cqw);
    aspect-ratio: auto;
    overflow: visible;
    pointer-events: none;
    isolation: isolate;

    &.offscreen { content-visibility: hidden; }

    // 阴影单独绘制，避免每张图片加载时对整叠图片再做一次滤镜合成。
    &:not(:empty)::after {
      content: "";
      position: absolute;
      inset: 12% 0 0;
      z-index: -1;
      border-radius: 16px;
      box-shadow: 0 2px 8px rgb(0 0 0 / 9%);
    }

    .folderBack {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      transform: scaleX(-1);
    }

    .sheet {
      position: absolute;
      width: 76%;
      height: 68%;
      overflow: hidden;
      border: 1px solid var(--el-border-color);
      border-radius: var(--ui-radius-large);
      background: var(--folderSurface);
      box-shadow: var(--el-box-shadow-lighter);
      transform: translate(calc(var(--spread, 0) * var(--x)), calc(var(--spread, 0) * var(--y))) rotate(calc(var(--spread, 0) * var(--angle)));

      &:nth-child(1) { z-index: 4; top: 16%; left: 14%; --x: 8%; --y: -25%; --angle: 7deg; }
      &:nth-child(2) { z-index: 3; top: 12%; left: 12%; --x: 1%; --y: -17%; --angle: 2deg; background: var(--el-fill-color-dark); }
      &:nth-child(3) { z-index: 2; top: 8%; left: 11%; --x: -4%; --y: -8%; --angle: -3deg; }
      &:nth-child(4) { z-index: 1; top: 4%; left: 10%; --x: -9%; --y: 0%; --angle: -7deg; background: var(--folderBack); }

      @media (prefers-reduced-motion: no-preference) {
        transition: transform 220ms cubic-bezier(0.23, 1, 0.32, 1);
      }

      img { object-position: 50% 35%; }
    }

    .folderPocket {
      position: absolute;
      z-index: 5;
      inset: auto 0.5px 0.5px;
      width: calc(100% - 1px);
      height: calc(66% - 1px);
      color: var(--folderBorder, var(--el-border-color-light));
      overflow: visible;
    }
  }
}
</style>
