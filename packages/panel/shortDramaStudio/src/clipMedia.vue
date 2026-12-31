<template>
  <div ref="cell" class="clipMedia">
    <span v-if="error" role="alert">{{ error }}</span>
    <videoPlayer v-else-if="url && preview" ref="player" :key="url" :src="url" :label="label" :active="active" :autoplay="autoplay" />
    <button v-else-if="!preview" type="button" class="cover" :aria-label="'预览' + label" @click.stop="emit('play')">
      <video v-if="url" :src="url" muted playsinline preload="metadata" aria-hidden="true" />
      <studioIcon name="play" />
    </button>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { usePanel, type PanelVideoPlayer } from "@toonflow/panel-scaffold/runtime";
import type { StudioContext } from "./studioTypes";
import studioIcon from "./studioIcon.vue";

const props = defineProps<{ ctx: StudioContext; path: string; active: boolean; label: string; preview?: boolean; autoplay?: boolean }>();
const emit = defineEmits<{ play: [] }>();
const { videoPlayer } = usePanel().components;
const cell = ref<HTMLElement>();
const player = ref<PanelVideoPlayer>();
const onScreen = ref(false);
const url = ref("");
const error = ref("");

let observer: IntersectionObserver | undefined;
onMounted(() => {
  if (props.preview || !cell.value || !window.IntersectionObserver) {
    onScreen.value = true;
    return;
  }
  // 长剧集和版本列表只为视口附近的封面申请媒体地址。
  observer = new IntersectionObserver(([entry]) => { onScreen.value = !!entry?.isIntersecting; }, { rootMargin: "200px" });
  observer.observe(cell.value);
});
onBeforeUnmount(() => observer?.disconnect());

watch(() => props.active && onScreen.value && props.path, async (path, _, cleanup) => {
  url.value = error.value = "";
  if (!path) return;
  let current = true;
  try {
    const lease = props.ctx.files.acquireUrl(path);
    cleanup(() => { current = false; lease.release(); });
    const src = await lease.url;
    if (current) url.value = src;
  } catch (cause) {
    if (current) error.value = cause instanceof Error ? cause.message : "视频读取失败";
  }
}, { immediate: true });

function pauseFrame() {
  player.value?.pause();
  return player.value?.getVideoElement();
}
defineExpose({ pauseFrame });
</script>

<style scoped lang="scss">
.clipMedia {
  width: 100%;
  height: 100%;
  min-height: 0;
  display: grid;
  place-items: center;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  overflow: hidden;
  border-radius: var(--ui-radius);
  background: #101114;
  color: #fff;
  span { padding: 8px; overflow-wrap: anywhere; }
  .cover {
    display: grid;
    place-items: center;
    position: relative;
    width: 100%;
    height: 100%;
    background: transparent;
    color: inherit;
    border: 0;
    cursor: pointer;
    video { position: absolute; width: 100%; height: 100%; object-fit: contain; }
    svg { position: relative; font-size: 34px; fill: currentColor; filter: drop-shadow(0 2px 4px #0009); }
    &:focus-visible {
      outline: none;
      svg { border-radius: 50%; background: #101114bf; outline: 2px solid currentColor; outline-offset: 2px; }
    }
    &:hover svg { transform: scale(1.1); }
  }
}
</style>
