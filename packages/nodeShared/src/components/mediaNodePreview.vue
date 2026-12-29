<template>
  <div
    class="mediaNodePreview"
    @load.capture="readSize"
    @loadedmetadata.capture="readSize"
    @resize.capture="readSize">
    <slot />
    <div v-if="failureReason || referencesChanged || updateLabel" class="resultMarks">
      <el-tooltip v-if="failureReason" :content="failureReason" :trigger="['hover', 'focus', 'click']" :persistent="false" :popperStyle="detailStyle">
        <button type="button" class="failureMark nodrag nopan" :aria-label="`生成失败，${failureReason}`" @pointerdown.stop @click.stop @dblclick.stop>
          <icon-alert-circle-filled :size="20" />
        </button>
      </el-tooltip>
      <el-tooltip v-if="referencesChanged" content="参考素材已变化，当前结果仍使用之前的素材" :trigger="['hover', 'focus', 'click']" :persistent="false">
        <button type="button" class="referenceMark nodrag nopan" aria-label="参考素材已变化，当前结果仍使用之前的素材" @pointerdown.stop @click.stop @dblclick.stop />
      </el-tooltip>
      <span v-if="updateLabel" class="updateDot" role="img" :aria-label="updateLabel" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ElTooltip } from "element-plus";
import { IconAlertCircleFilled } from "@tabler/icons-vue";

const detailStyle = { maxWidth: "min(360px, 80vw)", maxHeight: "40vh", overflow: "auto", overflowWrap: "anywhere", whiteSpace: "pre-wrap" } as const;
// 原图或视频加载后报告它的像素尺寸，由节点用 useMediaSize 的 remember 记住；缩略图不经过这里。
const props = defineProps<{ src: string; updateLabel?: string; referencesChanged?: boolean; failureReason?: string }>();
const emit = defineEmits<{ size: [width: number, height: number, preview: boolean] }>();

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
  .resultMarks {
    position: absolute;
    top: 3px;
    right: 3px;
    z-index: 1;
    display: flex;
    align-items: center;
    pointer-events: none;

    button {
      display: grid;
      place-items: center;
      width: 24px;
      height: 24px;
      padding: 0;
      border: 0;
      background: transparent;
      pointer-events: auto;
      cursor: help;
    }
    .failureMark svg {
      border-radius: 50%;
      background: #fff;
      color: var(--el-color-danger);
    }
    .referenceMark::before, .updateDot {
      content: "";
      width: 9px;
      height: 9px;
      border-radius: 50%;
      background: var(--el-color-warning);
      box-shadow: 0 0 0 2px #fff, 0 1px 4px 1px #0004;
    }
    .updateDot { margin: 5px; background: var(--el-color-danger); }
  }
}
</style>
