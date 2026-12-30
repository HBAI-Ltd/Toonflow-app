<template>
  <div
    class="mediaNodePreview"
    @load.capture="readSize"
    @loadedmetadata.capture="readSize"
    @resize.capture="readSize">
    <slot />
    <div v-if="notice?.stopped.value" class="stoppedNotice nodrag nopan" role="status" @pointerdown.stop @click.stop @dblclick.stop>
      <span>已停止等待</span>
      <button v-if="notice.charge.value" type="button" :disabled="notice.checking.value" title="查询原任务费用，不会重新生成"
        @click="notice.review()">{{ notice.checking.value ? '正在查询…' : notice.charge.value }}</button>
    </div>
    <el-tooltip v-if="referenceNotice" :content="referenceNotice" :trigger="['hover', 'focus', 'click']" :persistent="false"
      :popperStyle="detailStyle" @show="highlightChanges(true)" @hide="highlightChanges(false)">
      <button type="button" class="referenceMark nodrag nopan" :aria-label="referenceNotice" @pointerdown.stop @click.stop @dblclick.stop />
    </el-tooltip>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, watch } from "vue";
import { ElTooltip } from "element-plus";
import { generationNoticeKey, referenceChangesKey } from "../generationChanges";

const detailStyle = { maxWidth: "min(360px, 80vw)", maxHeight: "40vh", overflow: "auto", overflowWrap: "anywhere", whiteSpace: "pre-wrap" } as const;
// 原图或视频加载后报告它的像素尺寸，由节点用 useMediaSize 的 remember 记住；缩略图不经过这里。
const props = defineProps<{ src: string; hideReferenceNotice?: boolean }>();
const emit = defineEmits<{ size: [width: number, height: number, preview: boolean] }>();
const references = inject(referenceChangesKey, undefined);
const notice = inject(generationNoticeKey, undefined);
const referenceNotice = computed(() => props.hideReferenceNotice ? undefined : references?.changes.value?.message);
function highlightChanges(active: boolean) {
  if (references) references.active.value = active;
}
if (references) watch(referenceNotice, notice => { if (!notice) highlightChanges(false); });

function readSize(event: Event) {
  const media = event.target;
  if (!(media instanceof HTMLImageElement || media instanceof HTMLVideoElement)) return;
  if (!props.src || media.currentSrc !== media.src) return;
  const [width, height] = media instanceof HTMLImageElement
    ? [media.naturalWidth, media.naturalHeight]
    : [media.videoWidth, media.videoHeight];
  if (!width || !height) return;
  // 兼容预览（如 FFmpeg 补边转码后的视频）地址与原文件不同，标记为预览尺寸以免覆盖原文件元数据。
  let preview = false;
  try {
    preview = media.currentSrc !== new URL(props.src, document.baseURI).href;
  } catch {
    preview = media.currentSrc !== props.src;
  }
  emit("size", width, height, preview);
}
</script>

<style scoped lang="scss">
.mediaNodePreview {
  .stoppedNotice {
    position: absolute;
    left: 6px;
    top: 6px;
    z-index: 1;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 4px 7px;
    border-radius: 6px;
    background: var(--el-bg-color-overlay);
    color: var(--el-text-color-regular);
    font-size: 12px;
    button { border: 0; padding: 0; background: none; color: var(--el-color-primary); cursor: pointer; font: inherit; }
  }
  .referenceMark {
    position: absolute;
    top: 3px;
    right: 3px;
    z-index: 1;
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 0;
    background: transparent;
    cursor: help;

    &::before {
      content: "";
      width: 9px;
      height: 9px;
      border-radius: 50%;
      background: var(--el-color-warning);
      box-shadow: 0 0 0 2px #fff, 0 1px 4px 1px #0004;
    }
  }
}
</style>
