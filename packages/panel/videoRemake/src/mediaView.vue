<template>
  <div class="mediaView" @play.capture="onPlay" @timeupdate.capture="stopAtEnd">
    <span v-if="error" role="alert">{{ error }}</span>
    <videoPlayer v-else-if="video && url" ref="player" :src="url" :active="active" :label="label" :startTime="start" />
    <img v-else-if="url" :src="url" loading="lazy" :alt="label" @error="error = '图片读取失败'" />
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from "vue";
import { usePanel, type PanelVideoPlayer } from "@toonflow/panel-scaffold/runtime";

const props = defineProps<{ path: string; label: string; video?: boolean; active?: boolean; start?: number; end?: number }>();
const emit = defineEmits<{ play: [] }>();
const { files, components: { videoPlayer } } = usePanel();
const workspace = files.getWorkspaceFiles();
const url = ref("");
const error = ref("");
const player = ref<PanelVideoPlayer>();

watch(() => props.path, async (path, _, onCleanup) => {
  url.value = error.value = "";
  let current = true;
  try {
    const lease = workspace.acquireUrl(path);
    onCleanup(() => { current = false; lease.release(); });
    const src = await lease.url;
    if (current) url.value = src;
  } catch (cause) {
    if (current) error.value = cause instanceof Error ? cause.message : "素材读取失败";
  }
}, { immediate: true });

// 原片始终复用一个播放器，切换镜头只定位播放时间，不重新加载整段视频。
watch(() => props.start, start => {
  const video = player.value?.getVideoElement();
  if (video && start !== undefined) {
    video.pause();
    if (video.readyState) video.currentTime = start;
  }
});

function onPlay(event: Event) {
  const video = event.target;
  if (!(video instanceof HTMLVideoElement)) return;
  emit("play");
  if (props.start !== undefined && props.end !== undefined && (video.currentTime < props.start || video.currentTime >= props.end)) {
    video.currentTime = props.start;
  }
}

function stopAtEnd(event: Event) {
  const video = event.target;
  if (props.end === undefined || !(video instanceof HTMLVideoElement) || video.paused || video.seeking) return;
  if (video.currentTime >= props.end) {
    video.pause();
    video.currentTime = props.start ?? 0;
  } else if (props.start !== undefined && video.currentTime < props.start - 0.01) video.currentTime = props.start;
}

defineExpose({ pause: () => player.value?.pause(), getVideoElement: () => player.value?.getVideoElement() });
</script>

<style scoped lang="scss">
.mediaView {
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--el-fill-color-darker);
  color: var(--el-text-color-regular);
  border-radius: var(--ui-radius);
  img { width: 100%; height: 100%; display: block; object-fit: contain; }
  span { display: block; padding: 8px; overflow-wrap: anywhere; font-size: 12px; }
}
</style>
