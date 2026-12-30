<template>
  <section class="composer" :class="{ moreAssets: brief.mode === 'video' || brief.images.length }" aria-label="复刻创作">
    <div ref="scrollArea" class="materials">
      <header>
        <h2><studioIcon name="magic" />{{ project ? "整片改编" : "新建复刻" }}</h2>
        <slot name="scope" />
      </header>
      <div v-show="!selecting" ref="uploads" class="uploads">
        <input ref="sourcePicker" type="file" hidden accept="video/*,.mkv,.m4v,.ts" @change="pick($event, 'source')" />
        <input ref="imagePicker" type="file" hidden multiple accept="image/jpeg,image/png,image/webp" @change="pick($event, 'images')" />
        <input ref="videoPicker" type="file" hidden accept="video/mp4,.mp4" @change="pick($event, 'video')" />
        <button type="button" class="upload" :class="{ dragging: dragging === 'source', loaded: hasSource }"
          :disabled="busy || reviewing" @click="project?.shots.length ? emit('preview') : sourcePicker?.click()"
          @dragover.prevent="drag('source')" @dragleave="dragging = undefined" @drop.prevent="drop($event, 'source')">
          <mediaView v-if="project?.shots.length" :path="project.shots[0].image" label="" />
          <span v-else class="icon"><studioIcon name="film" /></span>
          <span class="caption">
            <strong>{{ hasSource ? '参考视频' : '上传参考视频' }}</strong>
            <small v-if="project?.shots.length">{{ project.shots.length }} 个镜头 · {{ Number(project.duration.toFixed(2)) }} 秒</small>
            <small v-else>{{ sourceName || (project?.source ? "重新选择视频" : "点击或拖入视频 · 最多 " + maxMb + " MB") }}</small>
          </span>
          <studioIcon :name="project?.shots.length ? 'video' : hasSource ? 'upload' : 'plus'" />
        </button>
        <template v-if="brief.mode === 'video'">
          <button ref="videoUpload" type="button" class="upload" :class="{ dragging: dragging === 'video' }"
            :disabled="busy || reviewing" @click="videoPicker?.click()" @dragover.prevent="drag('video')"
            @dragleave="dragging = undefined" @drop.prevent="drop($event, 'video')">
            <span class="icon"><studioIcon name="video" /></span>
            <span class="caption"><strong>{{ brief.targetVideo ? "更换目标视频" : "添加目标视频" }}</strong>
              <small>{{ brief.targetVideo && typeof brief.targetVideo !== "string" ? brief.targetVideo.name : "完整 MP4，包含音轨 · 选填" }}</small>
            </span>
            <studioIcon name="plus" />
          </button>
          <div v-if="brief.targetVideo" class="target">
            <mediaView v-if="typeof brief.targetVideo === 'string'" ref="target" video :path="brief.targetVideo"
              :active="active && !selecting" label="目标视频" @play="emit('play')" />
            <el-button link :disabled="busy || reviewing" @click="brief.targetVideo = undefined; emit('change')">移除目标视频</el-button>
          </div>
        </template>
        <button type="button" class="upload" :class="{ dragging: dragging === 'images' }"
          :disabled="busy || brief.images.length >= maxBriefImages" @click="imagePicker?.click()"
          @dragover.prevent="drag('images')" @dragleave="dragging = undefined" @drop.prevent="drop($event, 'images')">
          <span class="icon"><studioIcon name="image" /></span>
          <span class="caption">
            <strong>{{ brief.images.length ? '继续添加图片' : '添加你的素材' }}</strong>
            <small>{{ brief.images.length ? brief.images.length + ' / ' + maxBriefImages + ' 张' : '人物、产品或场景图 · 选填' }}</small>
          </span>
          <studioIcon name="plus" />
        </button>
        <div v-for="(item, index) in brief.images" :key="'path' in item ? item.path : previews[index]" class="asset">
          <mediaView v-if="'path' in item" :path="item.path" :label="item.name" />
          <img v-else :src="previews[index]" :alt="item.name" />
          <div>
            <div class="row">
              <label :for="requestId + index">图片 {{ index + 1 }} · 用途</label>
              <el-button link size="small" :disabled="busy || reviewing" @click="brief.images.splice(index, 1); emit('change')">移除</el-button>
            </div>
            <el-input :id="requestId + index" v-model="item.name" :maxlength="maxProjectNameLength" :disabled="busy"
              @input="emit('change', true)" @blur="emit('flush')" />
          </div>
        </div>
      </div>
      <slot />
    </div>
    <div class="message">
      <el-segmented v-model="brief.mode" :options="modeOptions" aria-label="整片改编方式" :disabled="busy || reviewing" @change="emit('change')" />
      <p v-if="brief.mode !== 'edit'" class="hint">{{ brief.mode === 'motion' ? '保留参考动作和节奏，指定新的角色或物品。' : '保留构图、运镜和节奏，可用目标视频提供人物和场景。' }}</p>
      <div class="inputBox">
        <label :for="requestId">{{ reviewing ? "继续调整方案" : "你想怎么改？" }}</label>
        <el-input :id="requestId" v-model="brief.request" type="textarea" :rows="3" resize="none" :maxlength="maxBriefLength"
          :disabled="busy" @input="!reviewing && emit('change', true)" @blur="emit('flush')" @keydown="shortcut" />
        <div class="row">
          <span class="limit">{{ brief.request.length }} / {{ maxBriefLength }}</span>
          <el-button ref="submitButton" type="primary" :disabled="busy || disabled || !brief.images.every(item => item.name.trim())"
            @click="submit">
            {{ submitLabel }}<studioIcon name="send" />
          </el-button>
        </div>
      </div>
      <div class="hint" role="status"><slot name="hint" /></div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from "vue";
import { ElButton, ElInput, ElSegmented } from "element-plus";
import { usePanel } from "@toonflow/panel-scaffold/runtime";
import { maxBriefImages, maxBriefLength, maxProjectNameLength, type Manifest, type NewRemake, type RemakeBrief } from "./projects";
import { modeOptions } from "./elements";
import mediaView from "./mediaView.vue";
import studioIcon from "./studioIcon.vue";

type UploadKind = "source" | "images" | "video";
const props = defineProps<{
  brief: RemakeBrief | NewRemake; project?: Manifest; active?: boolean; busy: boolean; disabled: boolean;
  submitLabel: string; reviewing?: boolean; selecting?: boolean;
}>();
const emit = defineEmits<{
  change: [typing?: boolean]; flush: []; submit: [trigger: HTMLElement]; files: [kind: UploadKind, files: File[]]; preview: []; play: [];
}>();
const { media } = usePanel();
const maxMb = (media?.maxSourceBytes ?? 100 * 1024 * 1024) / 1024 / 1024;
const sourceName = computed(() => "source" in props.brief ? props.brief.source?.name : "");
const hasSource = computed(() => !!(props.project?.source || sourceName.value));
const sourcePicker = ref<HTMLInputElement>();
const imagePicker = ref<HTMLInputElement>();
const videoPicker = ref<HTMLInputElement>();
const videoUpload = ref<HTMLButtonElement>();
const dragging = ref<UploadKind>();
const target = ref<InstanceType<typeof mediaView>>();
const submitButton = ref<InstanceType<typeof ElButton>>();
const requestId = useId();
const scrollArea = ref<HTMLElement>();
const uploads = ref<HTMLElement>();
const previews = ref<string[]>([]);
watch(() => props.brief.images.map(item => "file" in item ? item.file : undefined), (files, _, onCleanup) => {
  const urls = files.map(file => file ? URL.createObjectURL(file) : "");
  previews.value = urls;
  onCleanup(() => urls.forEach(url => { if (url) URL.revokeObjectURL(url); }));
}, { immediate: true });

watch(() => props.selecting, async selecting => {
  // 等 v-show 恢复素材区后再测量，隐藏时播放器的边界为零。
  await nextTick();
  if (props.selecting !== selecting) return;
  if (!selecting && target.value) revealAsset(target.value.$el);
  else scrollArea.value?.scrollTo({ top: 0 });
});
watch(() => props.brief.images.length, (count, old) => {
  if (count > old) revealAsset(uploads.value?.lastElementChild);
}, { flush: "post" });
watch([() => props.brief.mode, () => props.brief.targetVideo], ([mode]) => {
  if (mode === "video") revealAsset(target.value?.$el ?? videoUpload.value);
}, { flush: "post" });

// 转屏后仍让正在查看的目标视频露出控制栏；已经滚去看其他素材时不抢回位置。
watch(target, (player, _, onCleanup) => {
  const box = scrollArea.value;
  const media: HTMLElement | undefined = player?.$el;
  if (!box || !media) return;
  let controlsVisible = true;
  const trackScroll = () => {
    const bounds = box.getBoundingClientRect();
    const rect = media.getBoundingClientRect();
    controlsVisible = rect.bottom > bounds.top && rect.bottom <= bounds.bottom + 1;
  };
  const observer = new ResizeObserver(() => {
    if (controlsVisible && props.active && !props.selecting && media.clientHeight) revealAsset(media);
  });
  box.addEventListener("scroll", trackScroll);
  observer.observe(box);
  observer.observe(media);
  onCleanup(() => {
    box.removeEventListener("scroll", trackScroll);
    observer.disconnect();
  });
}, { flush: "post" });

function revealAsset(element?: Element | null) {
  const box = scrollArea.value;
  if (!box || !element) return;
  const asset = element.getBoundingClientRect();
  const bounds = box.getBoundingClientRect();
  if (asset.bottom > bounds.bottom) box.scrollBy({ top: asset.bottom - bounds.bottom + 8 });
  else if (asset.top < bounds.top && asset.height <= bounds.height) box.scrollBy({ top: asset.top - bounds.top - 4 });
}

function canUpload(kind: UploadKind) {
  return !props.busy && (!props.reviewing || kind === "images") && !(kind === "source" && props.project?.shots.length);
}

function drag(kind: UploadKind) {
  if (!canUpload(kind)) return;
  dragging.value = kind;
}

function drop(event: DragEvent, kind: UploadKind) {
  dragging.value = undefined;
  if (!canUpload(kind)) return;
  const files = Array.from(event.dataTransfer?.files ?? []);
  if (files.length) emit("files", kind, files);
}

function pick(event: Event, kind: UploadKind) {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  input.value = "";
  if (files.length && canUpload(kind)) emit("files", kind, files);
}

function submit(event: MouseEvent) {
  if (event.currentTarget instanceof HTMLElement) emit("submit", event.currentTarget);
}

function shortcut(event: Event | KeyboardEvent) {
  if (!(event instanceof KeyboardEvent) || event.key !== "Enter" || event.isComposing || event.shiftKey || event.altKey || event.repeat) return;
  event.preventDefault();
  submitButton.value?.$el.click();
}

function scrollLatest() {
  const box = scrollArea.value;
  if (box) box.scrollTop = box.scrollHeight;
}

defineExpose({ pause: () => target.value?.pause(), scrollLatest });
</script>

<style scoped lang="scss">
.composer {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  font-size: 14px;
  color: var(--el-text-color-primary);
  background: var(--el-bg-color);
  container: composer / inline-size;
  .materials {
    flex: 1;
    min-height: 132px;
    overflow: auto;
    padding: 0 20px 12px;
    scrollbar-width: thin;
    header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 6px;
      padding-block: 18px 16px;
      h2 {
        margin: 0;
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 17px;
        font-weight: 600;
        line-height: 1.5;
        svg { color: var(--el-color-primary); font-size: 20px; }
      }
    }
    .uploads {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 10px;
      .upload {
        display: flex;
        align-items: center;
        gap: 12px;
        width: 100%;
        min-height: 74px;
        padding: 10px 14px;
        border: 1px dashed var(--el-border-color);
        border-radius: var(--ui-radius-large);
        color: inherit;
        background: var(--el-fill-color-extra-light);
        text-align: start;
        font: inherit;
        cursor: pointer;
        > * { pointer-events: none; }
        > svg { font-size: 17px; color: var(--el-text-color-secondary); }
        .icon, .mediaView {
          display: grid;
          place-items: center;
          width: 44px;
          height: 44px;
          flex: none;
          border-radius: var(--ui-radius);
          background: var(--el-fill-color);
          color: var(--el-text-color-regular);
          font-size: 22px;
        }
        .mediaView { width: 66px; :deep(img) { object-fit: cover; } }
        .caption {
          flex: 1;
          min-width: 0;
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          gap: 5px;
          strong { font-weight: 500; }
          small { font-size: 12px; color: var(--el-text-color-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        }
        &.loaded { border-style: solid; border-color: var(--el-border-color-lighter); }
        &:hover:enabled, &.dragging { background: var(--el-color-primary-light-9); border-color: var(--el-color-primary); }
        &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 1px; }
        &:disabled { cursor: default; }
      }
      .asset {
        display: grid;
        grid-template-columns: 64px minmax(0, 1fr);
        align-items: center;
        gap: 12px;
        > img, .mediaView { width: 64px; height: 64px; border-radius: var(--ui-radius); object-fit: contain; }
        .row { margin-bottom: 4px; font-size: 13px; }
      }
      .target {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        align-items: center;
        .mediaView {
          width: 100%;
          aspect-ratio: 16 / 9;
          @container studio (max-width: 880px) { max-height: max(112px, calc(45dvh - 24px)); }
        }
      }
    }
  }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .message {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
    padding: 14px 20px 18px;
    .el-segmented { width: 100%; font-size: 13px; }
    .hint {
      margin: 0;
      line-height: 1.6;
      font-size: 12px;
      color: var(--el-text-color-secondary);
      overflow-wrap: anywhere;
      &:empty { display: none; }
    }
    .inputBox {
      border: 1px solid var(--el-border-color);
      border-radius: var(--ui-radius-large);
      background: var(--el-fill-color-blank);
      padding: 12px 14px 10px;
      &:focus-within { border-color: var(--el-color-primary); }
      label { display: block; font-size: 14px; font-weight: 500; }
      :deep(.el-textarea__inner) {
        padding: 7px 0;
        line-height: 1.6;
        color: var(--el-text-color-regular);
        box-shadow: none;
        background: transparent;
      }
      .limit { font-size: 12px; color: var(--el-text-color-placeholder); font-variant-numeric: tabular-nums; }
      .el-button { height: 32px; padding-inline: 13px; gap: 7px; svg { margin-inline-start: 6px; font-size: 16px; } }
    }
  }
  @media (max-height: 820px) {
    &.moreAssets {
      .materials {
        header { padding-block: 10px; }
        .uploads {
          gap: 7px;
          .upload {
            min-height: 54px;
            padding-block: 6px;
            .icon { width: 36px; height: 36px; font-size: 19px; }
            .caption { gap: 2px; }
          }
        }
      }
      .message { padding-block: 8px 12px; gap: 7px; }
    }
  }
  @container composer (max-width: 355px) {
    .materials, .message { padding-inline: 12px; }
    .materials .uploads .upload { padding-inline: 10px; gap: 8px; }
    .message .el-segmented { font-size: 12px; }
  }
}
</style>
