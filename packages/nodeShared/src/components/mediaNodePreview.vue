<template>
  <div
    class="mediaNodePreview"
    @load.capture="readSize"
    @loadedmetadata.capture="readSize"
    @resize.capture="readSize">
    <slot />
  </div>
</template>

<script setup lang="ts">
// 原图或视频加载后报告它的像素尺寸，由节点用 useMediaSize 的 remember 记住；缩略图不经过这里。
const props = defineProps<{ src: string }>();
const emit = defineEmits<{ size: [width: number, height: number] }>();

function readSize(event: Event) {
  const media = event.target;
  if (!(media instanceof HTMLImageElement || media instanceof HTMLVideoElement)) return;
  if (!props.src || media.currentSrc !== media.src) return;
  const [width, height] = media instanceof HTMLImageElement
    ? [media.naturalWidth, media.naturalHeight]
    : [media.videoWidth, media.videoHeight];
  if (width && height) emit("size", width, height);
}
</script>
