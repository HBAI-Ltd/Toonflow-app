<template>
  <div class="referenceItem" :class="{ highlighted: highlightedReference === referenceKey(item), changed }"
    role="group" :title="title" :aria-label="title" :aria-busy="preparingPreview"
    @click.stop="clickCard" @dblclick.stop.prevent="focusSource"
    @keydown.enter.self.stop.prevent="$event.altKey || !imageUrl ? focusSource() : openPreview()"
    @keydown.space.self.stop.prevent="openPreview()">
    <el-image
      v-if="imageUrl"
      class="preview imagePreview"
      :src="imageUrl"
      fit="cover"
      :alt="`预览引用 ${index}`"
      draggable="false"
      @load="handleLoaded"
      @error="handleError" />
    <video
      v-else-if="item.dataType === 'VIDEO' && mediaSrc && !preparingPreview && !previewError"
      class="preview"
      :src="mediaSrc"
      preload="auto"
      muted
      playsinline
      aria-hidden="true"
      @loadedmetadata="readDuration"
      @loadeddata="readVideoPreview"
      @error="handleError" />
    <component v-else :is="itemIcon" class="typeIcon" :size="21" aria-hidden="true" />
    <teleport v-if="previewing && imageUrl" to="body">
      <div @pointerup="finishPreviewClick">
        <el-image-viewer :urlList="[imageUrl]" @close="previewing = false" />
      </div>
    </teleport>
    <el-button
      class="removeButton nodrag nopan"
      :icon="IconX"
      circle
      :aria-label="`删除引用 ${index}`"
      title="删除引用"
      @pointerdown.stop
      @mousedown.stop
      @dblclick.stop
      @click.stop="emit('remove')" />
    <span class="indexBadge" :class="{ added }" aria-hidden="true" @animationend="added = false">{{ index }}</span>
    <span v-if="frame" class="frameBadge" aria-hidden="true">{{ frame === "firstFrame" ? "首" : "尾" }}</span>
    <div v-if="item.dataType === 'VIDEO' && mediaSrc && !preparingPreview && !previewError" class="videoInfo" aria-hidden="true">
      <icon-player-play :size="12" />
      <span v-if="duration">{{ duration }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useNodeId, useVueFlow } from "@vue-flow/core";
import { ElButton, ElImage, ElImageViewer, ElMessage } from "element-plus";
import { IconX, IconFileText, IconPhoto, IconVideo, IconMusic, IconPlayerPlay } from "@tabler/icons-vue";
import { useNodeFiles } from "@toonflow/nodes-scaffold/workspaceFiles";
import { useNodePersistence, type NodeDocumentContext } from "@toonflow/nodes-scaffold/nodeDocument";
import type { NodeData } from "@toonflow/nodes-scaffold/connection";
import type { NodeInputValue } from "@toonflow/nodes-scaffold/values";
import { useMediaPreview } from "../mediaPreview";
import { addedReferenceKey, highlightedReferenceKey, referenceKey } from "../useNodeReferences";
import { referenceChangesKey } from "../generationChanges";

const props = defineProps<{ item: NodeInputValue; index: number; frame?: "firstFrame" | "lastFrame" }>();
const emit = defineEmits<{ remove: []; preview: [url: string] }>();
const flow = useVueFlow();
const nodeId = useNodeId();
const documentContext = inject<NodeDocumentContext | undefined>("nodeDocument", undefined);
const getPersistence = useNodePersistence();
const focusDocumentNode = inject<((directory: string, canvasPath: string, id: string) => Promise<void>) | undefined>("focusDocumentNode", undefined);
const rememberCanvasView = inject<(() => void) | undefined>("rememberCanvasView", undefined);
const addedReference = inject(addedReferenceKey, undefined);
const highlightedReference = inject(highlightedReferenceKey, undefined);
const references = inject(referenceChangesKey, undefined);
const changed = computed(() => references?.active.value && references.changes.value?.keys.has(referenceKey(props.item)));
const added = ref(false);
if (addedReference) watch(addedReference, source => {
  if (source?.source === props.item.source && source.sourceHandle === props.item.sourceHandle) added.value = true;
});
const previewing = ref(false);
const previewReadError = ref("");
const duration = ref("");
const videoThumbnail = ref("");
const media = computed(() => props.item.value !== undefined && (props.item.dataType === "IMAGE" || props.item.dataType === "VIDEO") ? { ...props.item.value } : undefined);
const itemIcon = computed(() => props.item.dataType === "IMAGE" ? IconPhoto : props.item.dataType === "VIDEO" ? IconVideo : props.item.dataType === "AUDIO" ? IconMusic : IconFileText);
const title = computed(() => {
  const sourceName = props.item.dataType === "IMAGE" || props.item.dataType === "VIDEO" || props.item.dataType === "AUDIO"
    ? flow.findNode<NodeData>(props.item.source)?.data.label?.trim() : "";
  const content = props.item.value === undefined ? "暂无内容" : props.item.dataType === "STRING" ? props.item.value : props.item.dataType === "FILE" ? props.item.value.url.split(/[\\/]/).pop() || "文件" : props.item.dataType === "VIDEO" ? "视频" : props.item.dataType === "AUDIO" ? "音频" : "图片";
  const status = previewError.value || (preparingPreview.value ? "正在生成兼容预览…" : "");
  const frame = props.frame === "firstFrame" ? "首帧" : props.frame === "lastFrame" ? "尾帧" : "";
  return `引用 ${props.index}${frame ? `（${frame}）` : ""}：${sourceName ? `${sourceName}（${content}）` : content}${status ? `（${status}）` : ""}`;
});

watch(media, () => {
  previewReadError.value = "";
  duration.value = "";
  videoThumbnail.value = "";
});
const { useFileUrl } = useNodeFiles();
const previewUrl = useFileUrl(media, error => {
  previewReadError.value = error instanceof Error ? error.message : "读取引用文件失败";
});
const { src: mediaSrc, preparing: preparingPreview, error: mediaError, handleError, handleLoaded } = useMediaPreview(previewUrl, () => props.item.dataType === "VIDEO" ? "video" : "image");
const previewError = computed(() => previewReadError.value || mediaError.value);
const imageUrl = computed(() => props.item.dataType === "IMAGE" && !preparingPreview.value && !previewError.value ? mediaSrc.value : "");
watch(imageUrl, () => { previewing.value = false; });
watch(mediaSrc, () => { duration.value = ""; videoThumbnail.value = ""; }, { flush: "sync" });

watch([mediaSrc, previewError, preparingPreview, videoThumbnail], ([url, error, preparing, thumbnail]) => {
  emit("preview", error || preparing ? "" : props.item.dataType === "VIDEO" ? thumbnail : url);
}, { immediate: true });
onBeforeUnmount(() => emit("preview", ""));

let firstClick: MouseEvent | undefined;
function openPreview(event?: MouseEvent) {
  if (!imageUrl.value) return;
  firstClick = event;
  previewing.value = true;
}

function samePosition(event: MouseEvent) {
  const tolerance = event instanceof PointerEvent && event.pointerType === "touch" ? 12 : 4;
  return firstClick && event.timeStamp - firstClick.timeStamp <= 350 &&
    Math.hypot(event.clientX - firstClick.clientX, event.clientY - firstClick.clientY) <= tolerance;
}

// 首击立即预览，第二击落在预览层。图片拖动会阻止触屏 click，使用 pointerup 识别原位双击。
function finishPreviewClick(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || !samePosition(event)) return;
  if (event.target instanceof Element && event.target.closest(".el-image-viewer__btn")) return;
  void focusSource();
}

function clickCard(event: MouseEvent) {
  if (imageUrl.value) return openPreview(event);
  if (event instanceof PointerEvent && event.pointerType === "touch") {
    if (samePosition(event)) return focusSource();
    firstClick = event;
  }
}

async function focusSource() {
  firstClick = undefined;
  const source = flow.findNode(props.item.source);
  if (!source || source.hidden) return;
  previewing.value = false;
  if (nodeId && documentContext?.targets.has(nodeId)) {
    const context = getPersistence?.();
    if (context && focusDocumentNode) {
      await focusDocumentNode(context.directory, context.canvasPath, source.id)
        .catch(error => ElMessage.warning(error instanceof Error ? error.message : "无法聚焦来源节点"));
    }
    return;
  }
  rememberCanvasView?.();
  flow.removeSelectedElements();
  if (source.selectable !== false) flow.addSelectedNodes([source]);
  flow.nodesSelectionActive.value = false;
  await nextTick();
  if (flow.findNode(source.id) !== source || source.hidden) return;
  await flow.fitView({ nodes: [source.id], padding: 0.4, maxZoom: 1.4, duration: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 200 });
}

function readVideoPreview(event: Event) {
  const video = event.currentTarget as HTMLVideoElement;
  if (!handleLoaded(event)) { videoThumbnail.value = ""; return; }
  const canvas = document.createElement("canvas");
  const scale = 96 / Math.max(video.videoWidth, video.videoHeight);
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) return;
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  videoThumbnail.value = canvas.toDataURL("image/webp");
}

function readDuration(event: Event) {
  const seconds = (event.currentTarget as HTMLVideoElement).duration;
  if (!Number.isFinite(seconds) || seconds < 0) return;
  const totalSeconds = Math.floor(seconds);
  duration.value = `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, "0")}`;
}
</script>

<style scoped>
.referenceItem {
  position: relative;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  box-sizing: border-box;
  width: 48px;
  height: 48px;
  overflow: hidden;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--el-border-radius-base, 8px);
  background: var(--el-fill-color-light);
  color: var(--el-text-color-secondary);
  cursor: grab;
  user-select: none;

  &:active {
    cursor: grabbing;
  }

  &.changed {
    outline: 2px solid var(--el-color-warning);
    outline-offset: -2px;

    .indexBadge {
      color: var(--el-color-black);
      background: var(--el-color-warning);
    }
  }

  &.highlighted,
  &:focus-visible {
    outline: 2px solid var(--el-color-primary);
    outline-offset: -2px;
  }

  .preview {
    width: 100%;
    height: 100%;
    object-fit: cover;

    &.imagePreview { cursor: zoom-in; }
  }

  .removeButton {
    position: absolute;
    top: 2px;
    right: 2px;
    width: 18px;
    height: 18px;
    padding: 0;
    margin: 0;
  }

  .indexBadge {
    position: absolute;
    top: 2px;
    left: 2px;
    min-width: 13px;
    padding: 0 2px;
    border-radius: 3px;
    background: var(--el-bg-color-overlay);
    color: var(--el-text-color-primary);
    font-size: 9px;
    line-height: 13px;
    text-align: center;

    @media (prefers-reduced-motion: no-preference) {
      &.added { animation: selectionPop 200ms ease-out; }
    }
  }

  .frameBadge {
    position: absolute;
    bottom: 2px;
    left: 2px;
    padding: 0 3px;
    border-radius: 3px;
    background: #000b;
    color: #fff;
    font-size: 11px;
    line-height: 16px;
    pointer-events: none;
  }

  .videoInfo {
    position: absolute;
    right: 0;
    bottom: 0;
    left: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 2px;
    padding: 2px 3px;
    background: color-mix(in srgb, var(--el-bg-color-overlay) 85%, transparent);
    color: var(--el-text-color-primary);
    font-size: 9px;
    line-height: 12px;
  }
}
</style>
