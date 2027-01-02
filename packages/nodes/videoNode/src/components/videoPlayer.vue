<template>
  <div ref="root" class="videoPlayer" :class="{ editingFrame: !!$slots.frameOverlay }" :style="$slots.frameOverlay ? { '--frameAspect': frameAspect } : undefined" :aria-busy="preparingPreview" @pointerenter="hovered = true" @pointerleave="hovered = false" @fullscreenchange="readFullscreen">
    <video
      v-if="wanted && !checkingVersion && playbackSrc"
      ref="video"
      class="videoPreview"
      :class="{ posterHidden: posterSrc }"
      :src="playbackSrc"
      :data-original-src="playbackSrc === originalSrc ? src : undefined"
      :poster="poster"
      playsinline
      preload="auto"
      draggable="false"
      :aria-label="label"
      @loadedmetadata="readMetadata"
      @durationchange="readLateDuration"
      @loadeddata="readPreview"
      @timeupdate="readPlaybackTime"
      @seeking="constrainSeek"
      @play="beginPlayback"
      @pause="playing = false"
      @ended="playing = false"
      @volumechange="readVolume"
      @error="mediaError" />
    <div v-if="posterSrc" class="posterImage" aria-hidden="true" :style="{ backgroundImage: `url('${posterSrc}')` }" />
    <div v-if="$slots.frameOverlay && ready && video" class="overlayViewport"><slot name="frameOverlay" :video="video" /></div>
    <div v-if="preparingPreview || previewError" class="previewStatus" role="status">
      {{ preparingPreview ? "正在生成兼容预览…" : previewError }}
    </div>
    <div v-if="controlsWanted" v-show="!fullscreen" class="playerControls nodrag nopan nowheel" @pointerdown.stop @mousedown.stop @dblclick.stop @keydown.stop>
      <el-button class="playerButton playButton" text circle :icon="playing ? IconPlayerPause : IconPlayerPlay" :disabled="!ready" :aria-label="playing ? '暂停视频' : '播放视频'" :title="playing ? '暂停' : '播放'" @click="togglePlayback" />
      <span class="currentTime" :title="`${formatTime(currentTime)} / ${formatTime(duration)}`">{{ formatTime(currentTime) }}</span>
      <!-- ACT: 画布上每个播放器都挂着弹层；常驻会在预览挂载时逐个测量参考元素并强制整页布局，改为打开时才创建。 -->
      <el-slider class="progressSlider" :persistent="false" :modelValue="currentTime" :min="playRange?.start ?? 0" :max="playRange?.end ?? (duration || 1)" :step="0.01" :disabled="!ready || !duration" :formatTooltip="value => `${formatTime(value)} / ${formatTime(duration)}`" :formatValueText="formatTime" aria-label="视频播放进度" @input="seek" />
      <span class="durationLabel">{{ formatTime(duration) }}</span>
      <div class="volumeControl">
        <el-popover trigger="hover" placement="top" :persistent="false" :width="40" :teleported="!$slots.frameOverlay" :popperStyle="{ minWidth: '40px', padding: '8px 0', borderRadius: 'var(--el-border-radius-base)' }" :showArrow="false" :showAfter="80" :hideAfter="150" :disabled="!ready" @beforeEnter="volumeVisible = true" @afterLeave="volumeVisible = false">
          <template #reference>
            <el-button class="playerButton volumeButton" text circle :icon="muted || !volume ? IconVolumeOff : IconVolume" :disabled="!ready" :aria-pressed="muted || !volume" :aria-label="muted || !volume ? '取消静音' : '静音视频'" title="音量 · 点击切换静音" @click="toggleMute" />
          </template>
          <div class="volumePanel nodrag nopan nowheel" @pointerdown.stop @mousedown.stop @dblclick.stop @keydown.stop>
            <span class="volumeValue">{{ muted ? 0 : volume }}%</span>
            <el-slider class="volumeSlider" :modelValue="muted ? 0 : volume" vertical height="60px" :min="0" :max="100" :showTooltip="false" aria-label="视频音量" @input="setVolume" />
          </div>
        </el-popover>
      </div>
      <el-dropdown v-if="!readOnly && files" class="captureMenu" trigger="click" placement="top-end" :persistent="false" :disabled="!ready || capturing" @visibleChange="captureMenuVisible = $event" @command="captureFrame">
        <el-button class="playerButton" text circle :icon="IconPhotoScan" :loading="capturing" :disabled="!ready || capturing" :aria-expanded="captureMenuVisible" aria-label="截取视频帧" title="截取视频帧" />
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item command="current" :icon="IconPhotoScan">截取当前帧</el-dropdown-item>
            <el-dropdown-item command="first" :icon="IconPlayerSkipBack">截取首帧</el-dropdown-item>
            <el-dropdown-item command="last" :icon="IconPlayerSkipForward">截取尾帧</el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
      <el-button v-if="hostPlayer && !$slots.frameOverlay" class="playerButton fullscreenButton" text circle :icon="IconMaximize" :disabled="!ready" aria-label="全屏视频" title="全屏" @click="enterFullscreen" />
    </div>
    <div v-if="fullscreen && hostPlayer" class="fullscreenView nodrag nopan nowheel" @pointerdown.stop @mousedown.stop @dblclick.stop @keydown.stop @contextmenu.stop>
      <component :is="hostPlayer" ref="fullscreenPlayer" :src="playbackSrc" :label="label" :startTime="handoff.time" :autoplay="handoff.playing" :muted="handoff.muted" :initialVolume="handoff.volume" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, useSlots, watch, watchEffect, type Component, type ComponentPublicInstance } from "vue";
import { useNode, useVueFlow } from "@vue-flow/core";
import { ElButton, ElDropdown, ElDropdownMenu, ElDropdownItem, ElMessage, ElPopover, ElSlider } from "element-plus";
import { IconPlayerPlay, IconPlayerPause, IconVolume, IconVolumeOff, IconPhotoScan, IconPlayerSkipBack, IconPlayerSkipForward, IconMaximize } from "@tabler/icons-vue";
import { useNodeFiles } from "@toonflow/nodes-scaffold/workspaceFiles";
import type { NodeMediaValue } from "@toonflow/nodes-scaffold/values";
import { useNodeCollab, type NodeDocumentContext } from "@toonflow/nodes-scaffold/nodeDocument";
import { useVideoSource } from "@toonflow/node-shared/mediaSource";
import { useMediaPreview } from "@toonflow/node-shared/mediaPreview";
import { acquireMediaLoad, originalDemand, originalVideoCost, useMediaThumbnail, useNodeInViewport, useNodeVisible, useOriginalSlot } from "@toonflow/node-shared/mediaThumbnail";
import { thumbnailPath, thumbnailSizes } from "@toonflow/node-shared/mediaTypes";
import { capturePoster } from "../posterCapture";

// file 是 src 对应的工作区文件，用于读写封面缩略图；不传时始终加载并显示视频本身。eager 表示调用方一直需要视频的元数据（或还不知道它的尺寸），不等到用时才加载。
const { src, file, eager = false, label = "节点视频", readOnly = false, audioGain, hoverPlaying = false, playRange } = defineProps<{ src: string; file?: NodeMediaValue; eager?: boolean; label?: string; readOnly?: boolean; audioGain?: number; hoverPlaying?: boolean; playRange?: { start: number; end: number } }>();
const emit = defineEmits<{ loadedmetadata: [event: Event]; ready: [ready: boolean] }>();
const root = ref<HTMLDivElement>();
const video = ref<HTMLVideoElement>();
// 全屏用宿主的全局播放器（倍速、设置等更完整的控件）：节点插件不能引用宿主组件，由宿主在应用入口提供；宿主没有提供时没有全屏。
const hostPlayer = inject<Component | undefined>("hostVideoPlayer", undefined);
const fullscreenPlayer = ref<ComponentPublicInstance & { getVideoElement?: () => HTMLVideoElement | undefined }>();
// 进入全屏时交给宿主播放器的播放位置和播放状态。
const handoff = { time: 0, playing: false, muted: false, volume: 1 };
const frameAspect = ref(16 / 9);
const fullscreen = ref(false);
const ready = ref(false);
watch(ready, value => emit("ready", value), { immediate: true, flush: "sync" });
const poster = ref("");
const playing = ref(false);
const muted = ref(false);
const volume = ref(100);
let lastVolume = 100;
const currentTime = ref(0);
const duration = ref(0);
let metadataRead = false;
const capturing = ref(false);
const captureMenuVisible = ref(false);
// ACT: 只读预览挂载时不连接节点和工作区；从只读切换到编辑模式时重新挂载播放器。
const node = readOnly ? undefined : useNode().node;
const collab = node ? useNodeCollab() : undefined;
const flow = readOnly ? undefined : useVueFlow();
const files = readOnly ? undefined : useNodeFiles();
const getCanvas = inject<(() => { id: string } | undefined) | undefined>("canvas", undefined);
let captureController: AbortController | undefined;
// 画布上的视频平时只显示与缩放相称的封面缩略图，视频本身到需要时才加载，用完就放掉、回到只显示封面，画面不参与绘制与合成；
// 用户亲手播放、暂停、定位或全屏过的保留到换视频。指针悬停自动播放的不算：指针离开就放掉，下次悬停从头播放。
const documentContext = readOnly ? undefined : inject<NodeDocumentContext | undefined>("nodeDocument", undefined);
const thumbnail = readOnly ? undefined : useMediaThumbnail(() => file);
const visible = readOnly ? undefined : useNodeVisible();
const inView = readOnly ? undefined : useNodeInViewport();
const hovered = ref(false);
const volumeVisible = ref(false);
const wanted = ref(false);
const { src: originalSrc, version: originalVersion, checking: checkingVersion } = useVideoSource(() => src, () => file, wanted, files?.getWorkspaceFiles);
const { src: playbackSrc, sourceVersion: previewSourceVersion, preparing: preparingPreview, error: previewError, handleError, handleLoaded } = useMediaPreview(originalSrc, "video");
const previewSrc = computed(() => playbackSrc.value === originalSrc.value ? src : playbackSrc.value);
// 这个视频还没有播放或定位过。
const untouched = ref(true);
// 用户亲手播放、暂停、定位或全屏过这个视频。
const kept = ref(false);
const inDocument = computed(() => !!(node && documentContext?.targets.has(node.id)));
// 用户正在用这个视频（指针在画面上、选中节点、全屏、挂到文档），或这个视频没有缩略图可用（只读预览、宿主不提供）：立即加载。
// 音量面板和截帧菜单不在播放器元素里，指针移上去就算离开了画面：它们开着时同样算正在用。
// 选中的节点离开视口附近就不算：全选后视口外的视频不占额度，留给眼前的节点。
const attended = computed(() => hoverPlaying || hovered.value || volumeVisible.value || captureMenuVisible.value);
const selected = computed(() => !!node?.selected && !!inView?.value);
const interactive = computed(() => !thumbnail?.supported.value || attended.value || fullscreen.value || selected.value || inDocument.value);
// 只是为了读尺寸、截封面（eager、在视口附近而还没有封面）：排队加载，见 acquireMediaLoad。
// 封面不够清晰（放大到超过最大一档、同屏节点太多而少用了高档位）时不自动加载，指针移上去或选中后才显示视频本身。
const background = computed(() => eager || (!!thumbnail?.missing.value && !!visible?.value));
// 画布上的视频按页面共用的原文件额度加载（见 useOriginalSlot）：全屏、正在播放、挂到文档的总是加载；其次是指针所在、选中的；
// 最后是只为读尺寸、截封面而加载的，没有缩略图可用的，和用户用过、保留着播放状态的。只读预览不在画布上，不占额度。
const allowed = readOnly ? ref(true) : useOriginalSlot(() => fullscreen.value || playing.value || inDocument.value ? originalDemand.pinned
  : attended.value ? originalDemand.attended : selected.value ? originalDemand.selected
    : interactive.value || background.value || kept.value ? originalDemand.background : 0, () => originalVideoCost);
let loadSlot: ReturnType<typeof acquireMediaLoad> | undefined;
function settleLoad() {
  loadSlot?.release();
  loadSlot = undefined;
}
watch([() => src, interactive, background, allowed], ([source, now, later, permitted], previous) => {
  if (source !== previous?.[0]) {
    wanted.value = false;
    settleLoad();
  }
  if (now && permitted) return void (wanted.value = true);
  if (!later || !permitted) {
    // 用完的视频放掉，回到只显示封面，播放状态一并复位（放掉的元素不会再发暂停事件）；用户亲手用过的保留，额度收回时也放掉。还在排队的也不再加载。
    // 否则第一次打开有几百个视频的画布、或指针在一堆视频上划过、停留，每个视频都会留下一个解码器。
    if (wanted.value && (!kept.value || !permitted)) {
      wanted.value = false;
      ready.value = false;
      playing.value = false;
      untouched.value = true;
      kept.value = false;
      currentTime.value = 0;
    }
    return settleLoad();
  }
  if (wanted.value || loadSlot) return;
  const slot = loadSlot = acquireMediaLoad();
  void slot.granted.then(() => {
    if (loadSlot !== slot) return;
    wanted.value = true;
    if (ready.value) settleLoad();
  });
  // 不用同步监听：“是否在视口附近”和“有没有封面”先后更新时，要等两者都更新完再判断。
}, { immediate: true });
// 就绪后让出加载名额；还要截封面的等截完、写完再让出（见下面的 posterPending），同时在加载和截帧的视频不超过队列的上限。
watch([ready, previewError], ([loaded, failed]) => { if (failed || (loaded && !posterPending())) settleLoad(); });
onBeforeUnmount(settleLoad);
// 视频元素从页面移除后，浏览器要到垃圾回收才停止它的加载和解码，迟到的事件还会让这里以为视频已经就绪：移除时立即卸载。
watch(video, (_current, previous) => {
  if (!previous) return;
  previous.removeAttribute("src");
  previous.load();
});
// 播放控件平时看不见，到指针第一次移到画面上、选中节点或全屏时才创建；只读预览和画面编辑里一直显示。
const controlsWanted = ref(readOnly || !!useSlots().frameOverlay);
watchEffect(() => { if (hovered.value || fullscreen.value || node?.selected) controlsWanted.value = true; });
// 视频就绪前用封面占位；就绪后，封面够清晰且没有播放、定位过时仍显示封面。
const posterSrc = computed(() => !ready.value || (thumbnail?.active.value && !thumbnail.coarse.value && untouched.value && !hoverPlaying && !fullscreen.value) ? thumbnail?.image.value?.src ?? "" : "");

// 视频还没有封面缩略图或封面已过期时，把首帧写到视频所在目录作为最大的一档，其余档位由服务端从它缩小。
// 文件名按约定以 .webp 结尾，内容在不支持 WebP 编码的内核上是 JPEG；浏览器与服务端都按内容识别格式。
let savedPoster = "";
// 首帧由发送视频的页面保存。接收方先用原视频，收到通知后再读取共享封面。
if (collab && node && thumbnail) onBeforeUnmount(collab.on(node.id, payload => {
  if (payload && typeof payload === "object" && "type" in payload && payload.type === "videoPoster"
    && "path" in payload && payload.path === file?.url) thumbnail.reload();
}));
// 就绪的视频是否还要截封面。
function posterPending() {
  return !!files && !!thumbnail?.missing.value && untouched.value && savedPoster !== file?.url
    && !(node && collab?.isRemoteChange?.(node.id));
}
if (thumbnail && files) watch([thumbnail.missing, ready], async ([, loaded]) => {
  const source = video.value;
  const path = file?.url;
  if (!loaded || !source || !path || !posterPending()) return;
  savedPoster = path;
  const slot = loadSlot;
  try {
    const size = thumbnailSizes.at(-1)!;
    const scale = Math.min(1, size / Math.max(source.videoWidth, source.videoHeight));
    const blob = await capturePoster(source, Math.max(1, Math.round(source.videoWidth * scale)), Math.max(1, Math.round(source.videoHeight * scale)));
    if (!blob || file?.url !== path) return;
    await files.getWorkspaceFiles().write(thumbnailPath(path, size), blob);
    if (node) collab?.send(node.id, { type: "videoPoster", path });
    if (file?.url !== path) return;
    thumbnail.reload();
  } catch (error) {
    // 封面只用于画布缩小时的显示；保存失败（只读、空间已满）时继续显示视频本身。
    console.warn("视频封面保存失败", error);
  } finally {
    if (slot && loadSlot === slot) settleLoad();
  }
});

watch(() => getCanvas?.()?.id, () => captureController?.abort(), { flush: "sync" });
watch(() => readOnly, value => { if (value) captureController?.abort(); }, { flush: "sync" });
watch(playbackSrc, () => {
  captureController?.abort();
  metadataRead = false;
  ready.value = false;
  poster.value = "";
  playing.value = false;
  untouched.value = true;
  kept.value = false;
  currentTime.value = 0;
  duration.value = 0;
}, { flush: "sync" });
onBeforeUnmount(() => captureController?.abort());

// 全屏的是播放器自己的容器，里面换成宿主播放器接着当前位置播放；这里的视频先暂停，退出时把看到的位置带回来。
// 容器真正进入全屏后才换：有的环境里全屏请求既不成功也不报错，提前换会让宿主播放器留在节点的小框里退不出去。
async function enterFullscreen() {
  if (!hostPlayer || !root.value || !video.value || !ready.value) return;
  kept.value = true;
  try {
    await root.value.requestFullscreen();
  } catch {
    ElMessage.error("无法进入视频全屏");
  }
}

function readFullscreen() {
  const active = !!root.value?.matches(":fullscreen");
  if (active === fullscreen.value) return;
  const source = video.value;
  if (active) {
    handoff.time = source?.currentTime ?? 0;
    handoff.playing = !!source && !source.paused;
    handoff.muted = source?.muted ?? muted.value;
    handoff.volume = source?.volume ?? volume.value / 100;
    source?.pause();
  } else {
    const full = fullscreenPlayer.value?.getVideoElement?.();
    if (source && full) {
      if (full.readyState >= HTMLMediaElement.HAVE_METADATA) seek(full.currentTime);
      if (full.volume !== handoff.volume) {
        const gain = Math.max(0, Math.min(1, audioGain ?? 1));
        if (gain) setVolume(Math.min(100, Math.round(full.volume * 100 / gain)));
      }
      source.muted = full.muted;
      readVolume();
    }
  }
  fullscreen.value = active;
}
// 宿主播放器的快捷键（空格、方向键）在它自己获得焦点后才生效。
watch(fullscreenPlayer, player => (player?.$el as HTMLElement | undefined)?.focus({ preventScroll: true }));

// getCurrentTime 直接读取视频元素，供外部逐帧跟随进度；currentTime 只在 timeupdate 时更新，间隔较粗。
// 裁剪预览共享同一版原片的转码任务，临时 Blob 地址仍由各自的所有者管理。
function clipSource(url: string) {
  return src === url && typeof originalVersion.value === "string" ? originalSrc.value : url;
}
defineExpose({ clipSource, enterFullscreen, ready, capturing, captureFrame, seek, playVideo, playing, pause: () => video.value?.pause(), sourceSrc: () => src, previewSrc, originalVersion, previewSourceVersion, duration, getCurrentTime: () => video.value?.currentTime ?? currentTime.value });

function constrainSeek() {
  const source = video.value;
  if (!source || !playRange) return;
  if (source.currentTime < playRange.start || source.currentTime > playRange.end) seek(source.currentTime);
}

function beginPlayback() {
  playing.value = true;
  untouched.value = false;
  if (playRange && video.value && (video.value.currentTime < playRange.start || video.value.currentTime >= playRange.end)) seek(playRange.start);
}

function readPlaybackTime() {
  const source = video.value;
  if (!source) return;
  if (playRange && !source.paused && source.currentTime >= playRange.end) {
    source.pause();
    seek(playRange.end);
  }
  currentTime.value = source.currentTime;
}

watch([() => playRange, playing, currentTime], ([range, active], _, cleanup) => {
  if (!range || !active || !video.value) return;
  const timer = window.setTimeout(readPlaybackTime, Math.max(16, (range.end - video.value.currentTime) * 1000 / (video.value.playbackRate || 1)));
  cleanup(() => window.clearTimeout(timer));
});

function formatTime(value: number) {
  const seconds = Math.floor(Number.isFinite(value) ? Math.max(0, value) : 0);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function readMetadata(event: Event) {
  if (event.currentTarget !== video.value) return;
  metadataRead = true;
  if (video.value?.videoWidth && video.value.videoHeight) frameAspect.value = video.value.videoWidth / video.value.videoHeight;
  const value = video.value?.duration ?? 0;
  duration.value = Number.isFinite(value) && value > 0 ? value : 0;
  emit("loadedmetadata", event);
}

function readLateDuration(event: Event) {
  if (event.currentTarget !== video.value) return;
  const length = video.value?.duration;
  if (!metadataRead || !length || !Number.isFinite(length) || length <= 0 || length === duration.value) return;
  const firstDuration = !duration.value;
  duration.value = length;
  // 时长校正只更新展示，避免编辑器重新定位或清空正在分析的预览。
  if (firstDuration) emit("loadedmetadata", event);
}

function readPreview(event: Event) {
  const source = event.currentTarget as HTMLVideoElement;
  // 已经放掉的视频元素迟到的事件不改这里的状态。
  if (source !== video.value) return;
  if (!handleLoaded(event)) { ready.value = false; source.pause(); return; }
  ready.value = true;
  previewError.value = "";
  // 视频有封面缩略图可用时不再另外生成：这里要在主线程同步读回一帧并编码，每个视频要几十毫秒，而且每次加载都要做一遍。
  if (poster.value || thumbnail?.supported.value) return;
  try {
    const canvas = document.createElement("canvas");
    // ACT: 复用已解码帧，封面最长边限制为 640px；更高清画面由视频播放提供。
    const scale = Math.min(1, 640 / Math.max(source.videoWidth, source.videoHeight));
    canvas.width = Math.max(1, Math.round(source.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(source.videoHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) return;
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    poster.value = canvas.toDataURL("image/jpeg", 0.8);
  } catch (error) {
    console.warn("视频封面生成失败", error);
  }
}

function mediaError(event: Event) {
  if (video.value?.currentSrc !== playbackSrc.value) return;
  ready.value = false;
  playing.value = false;
  if ([3, 4].includes(video.value?.error?.code ?? 0)) handleError(event);
  else previewError.value = "无法预览该视频";
}

let hoverTimer: number | undefined;
watch([() => hoverPlaying, ready], ([hover, loaded], [wasHovered], onCleanup) => {
  if (fullscreen.value) return;
  if (hover && loaded) {
    hoverTimer = window.setTimeout(() => {
      if (!fullscreen.value) void playVideo(true);
    }, 250);
    onCleanup(() => window.clearTimeout(hoverTimer));
  } else if (wasHovered) video.value?.pause();
});

async function playVideo(fromHover = false) {
  const source = video.value;
  if (!source) return;
  // 指针悬停自动开始的播放不算用户用过。
  if (!fromHover) kept.value = true;
  try {
    await source.play();
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return;
    if (fromHover && error instanceof DOMException && error.name === "NotAllowedError" && !source.muted) {
      if (hoverPlaying && ready.value && video.value === source) {
        source.muted = true;
        await playVideo(true);
      }
      return;
    }
    ElMessage.error("视频播放失败");
  }
}

function togglePlayback() {
  window.clearTimeout(hoverTimer);
  kept.value = true;
  if (playing.value) video.value?.pause();
  else void playVideo();
}

function seek(value: number | number[]) {
  if (!video.value || !Number.isFinite(value)) return;
  untouched.value = false;
  kept.value = true;
  video.value.currentTime = Math.min(playRange?.end ?? duration.value, Math.max(playRange?.start ?? 0, Number(value)));
  currentTime.value = video.value.currentTime;
}

function readVolume() {
  if (!video.value) return;
  if (audioGain === undefined) volume.value = Math.round(video.value.volume * 100);
  muted.value = video.value.muted;
  if (volume.value > 0) lastVolume = volume.value;
}

function applyVolume() {
  if (video.value) video.value.volume = volume.value / 100 * Math.max(0, Math.min(1, audioGain ?? 1));
}
watch([video, () => audioGain], ([el], [before]) => {
  if (!el) return;
  // 放掉后重新加载的视频元素沿用之前的静音和音量。
  if (el !== before) el.muted = muted.value;
  applyVolume();
});

function setVolume(value: number | number[]) {
  if (!video.value || typeof value !== "number" || !Number.isFinite(value)) return;
  volume.value = Math.min(100, Math.max(0, value));
  applyVolume();
  video.value.muted = volume.value === 0;
  readVolume();
}

function toggleMute() {
  if (!video.value) return;
  const silent = video.value.muted || volume.value === 0;
  if (volume.value === 0) { volume.value = lastVolume; applyVolume(); }
  video.value.muted = !silent;
  readVolume();
}

function loadFrame(source: HTMLVideoElement, time: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => finish(new Error("视频帧读取超时")), 15000);
    function finish(error?: unknown) {
      clearTimeout(timer);
      source.onloadeddata = null;
      source.onseeked = null;
      source.onerror = null;
      signal.removeEventListener("abort", abort);
      error ? reject(error) : resolve();
    }
    function abort() { finish(signal.reason); }
    source.onloadeddata = () => {
      if (time === 0) finish();
      else source.currentTime = time;
    };
    source.onseeked = () => finish();
    source.onerror = () => finish(new Error("无法读取视频帧"));
    signal.addEventListener("abort", abort, { once: true });
    source.src = playbackSrc.value;
    source.load();
    if (signal.aborted) abort();
  });
}

async function captureFrame(command: "current" | "first" | "last") {
  if (readOnly || !node || !flow || !files || !video.value || !ready.value || capturing.value) return;
  const { addNodes, findNode, getNodes, nodeTypes } = flow;
  if (!nodeTypes?.value?.["remote-imageNode"]) return void ElMessage.error("请先启用图片节点插件");
  capturing.value = true;
  const controller = captureController = new AbortController();
  const id = crypto.randomUUID();
  let frameVideo: HTMLVideoElement | undefined;
  let uploadStarted = false;
  let committed = false;
  let workspace: ReturnType<NonNullable<typeof files>["getWorkspaceFiles"]> | undefined;
  try {
    let source = video.value;
    if (command !== "current") {
      frameVideo = document.createElement("video");
      frameVideo.muted = true;
      frameVideo.preload = "auto";
      // 用独立视频解码首尾帧，不改变播放器当前进度；尾帧定位到结束前。
      await loadFrame(frameVideo, command === "first" ? 0 : Math.max(0, duration.value - 0.001), controller.signal);
      source = frameVideo;
    }
    controller.signal.throwIfAborted();
    const canvas = document.createElement("canvas");
    canvas.width = source.videoWidth;
    canvas.height = source.videoHeight;
    const context = canvas.getContext("2d");
    if (!context || !canvas.width || !canvas.height) throw new Error("视频帧尚未就绪");
    context.drawImage(source, 0, 0);
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("截图生成失败")), "image/png"));
    controller.signal.throwIfAborted();
    const frameLabel = { current: "当前帧", first: "首帧", last: "尾帧" }[command];
    const name = `${node.data.label || label} · ${frameLabel}`;
    if (findNode(node.id) !== node) throw new Error("画布节点已变化，请重新截帧");
    workspace = files.getWorkspaceFiles();
    uploadStarted = true;
    const path = await files.uploadFile(id, new File([blob], "frame.png", { type: "image/png" }));
    controller.signal.throwIfAborted();
    if (findNode(node.id) !== node || !nodeTypes?.value?.["remote-imageNode"]) throw new Error("画布节点已变化，请重新截帧");
    const x = node.computedPosition.x + node.dimensions.width + 40;
    let y = node.computedPosition.y;
    const width = 240 * canvas.width / canvas.height + 18;
    for (const other of [...getNodes.value].sort((a, b) => a.computedPosition.y - b.computedPosition.y)) {
      const position = other.computedPosition;
      if (position.x < x + width && position.x + other.dimensions.width > x && position.y < y + 300 && position.y + other.dimensions.height > y) y = position.y + other.dimensions.height + 24;
    }
    addNodes({ id, type: "remote-imageNode", position: { x, y }, data: { label: name, outputs: { image: { dataType: "IMAGE", value: { url: path, mimeType: "image/png" } } } } });
    committed = true;
    ElMessage.success("已截取为图片节点");
  } catch (error) {
    if (!controller.signal.aborted) ElMessage.error(error instanceof Error ? error.message : "截帧失败");
  } finally {
    if (frameVideo) { frameVideo.removeAttribute("src"); frameVideo.load(); }
    if (uploadStarted && !committed) {
      await workspace!.remove(`assets/${id}`, true).catch(error => {
        if (error?.response?.data?.data?.code !== "ENOENT") ElMessage.error("截帧中断，临时图片清理失败");
      });
    }
    capturing.value = false;
    captureController = undefined;
  }
}
</script>

<style scoped lang="scss">
.videoPlayer {
  position: relative;
  width: 100%;
  height: var(--nodeMediaHeight, auto);
  min-width: 0;
  min-height: 0;
  container-type: inline-size;
  border-radius: var(--el-border-radius-base);
  background: var(--el-fill-color-darker);
  cursor: grab;

  &:active { cursor: grabbing; }
  &:fullscreen {
    border-radius: 0;
    background: #000;
  }
  .fullscreenView {
    position: absolute;
    inset: 0;
    z-index: 1;
    // 宿主播放器的根元素也叫 videoPlayer，会套上上面给本组件根元素的样式：复位成铺满全屏。
    > .videoPlayer {
      height: 100%;
      border-radius: 0;
      background: #000;
      cursor: default;
    }
  }
  .previewStatus {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    padding: 16px;
    background: var(--el-fill-color-darker);
    color: var(--el-text-color-secondary);
    font-size: 12px;
    text-align: center;
    overflow: auto;
  }
  .videoPreview {
    display: block;
    width: 100%;
    height: var(--nodeMediaHeight, auto);
    max-height: var(--nodeMediaHeight, 240px);
    object-fit: contain;
    border-radius: var(--el-border-radius-base);
    pointer-events: none;

    // 仍占位并保持加载状态，只是不绘制。
    &.posterHidden { visibility: hidden; }
  }
  .posterImage {
    position: absolute;
    inset: 0;
    border-radius: var(--el-border-radius-base);
    background: center / contain no-repeat;
    pointer-events: none;
  }
  .playerControls {
    position: absolute;
    bottom: 0;
    left: 0;
    right: 0;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 8px 4px 4px;
    border-radius: 0 0 var(--el-border-radius-base) var(--el-border-radius-base);
    color: var(--el-text-color-primary);
    cursor: default;
    opacity: 0;
    pointer-events: none;
    transition: opacity 120ms ease;

    .playerButton {
      flex: none;
      width: 28px;
      height: 28px;
      margin: 0;
      padding: 0;
      font-size: 15px;
      &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
    }
    .volumeControl .volumeButton { color: var(--el-text-color-regular); }
    .currentTime, .durationLabel {
      white-space: nowrap;
      font-size: 11px;
      line-height: 16px;
      font-variant-numeric: tabular-nums;
    }
    .durationLabel { color: var(--el-text-color-secondary); }
    .progressSlider {
      flex: 1;
      min-width: 0;
      margin-inline: 4px;
      height: 16px;
      --el-slider-height: 2px;
      --el-slider-button-size: 8px;
      --el-slider-button-wrapper-size: 22px;

      :deep(.el-slider__button-wrapper) {
        top: 50%;
        display: grid;
        place-items: center;
        transform: translate(-50%, -50%);

        &::after { display: none; }
      }
    }

    @container (max-width: 230px) {
      gap: 0;
      padding-inline: 2px;
      .playerButton { width: 24px; height: 24px; }
      .currentTime, .durationLabel { font-size: 10px; }
    }
    @container (max-width: 200px) {
      .durationLabel { display: none; }
    }
    @container (max-width: 160px) {
      .currentTime { display: none; }
    }
    @media (prefers-reduced-motion: reduce) { transition: none; }
  }
  &:hover .playerControls, .playerControls:has(:focus-visible) {
    opacity: 1;
    pointer-events: auto;
  }
  &.editingFrame {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    justify-items: center;
    height: auto;
    background: #101114;
    cursor: default;
    --frameMaxHeight: min(40dvh, 380px);
    .videoPreview, .overlayViewport {
      grid-area: 1 / 1;
      width: min(100%, calc(var(--frameMaxHeight) * var(--frameAspect)));
      height: auto;
      max-height: none;
      aspect-ratio: var(--frameAspect);
      border-radius: 0;
    }
    .overlayViewport { position: relative; }
    .previewStatus { grid-area: 1 / 1; }
    .playerControls {
      position: relative;
      inset: auto;
      grid-area: 2 / 1;
      justify-self: stretch;
      padding: 3px 8px;
      background: var(--el-fill-color-light);
      opacity: 1;
      pointer-events: auto;
    }
  }
}
.volumePanel {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding-bottom: 4px;

  .volumeValue { color: var(--el-text-color-secondary); font-size: 10px; line-height: 14px; font-variant-numeric: tabular-nums; }
  .volumeSlider {
    --el-slider-height: 2px;
    --el-slider-button-size: 8px;
    --el-slider-button-wrapper-size: 22px;

    :deep(.el-slider__button-wrapper) {
      left: 50%;
      display: grid;
      place-items: center;
      transform: translate(-50%, 50%);

      &::after { display: none; }
    }
  }
}
</style>
