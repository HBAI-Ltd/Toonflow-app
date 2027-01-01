<template>
  <section class="composer" :class="{ moreAssets: brief.images.length }" aria-label="复刻创作">
    <div ref="scrollArea" class="materials">
      <header>
        <h2><studioIcon name="magic" />整片改编</h2>
        <slot name="scope" />
      </header>
      <div v-show="!selecting" ref="uploads" class="uploads">
        <input ref="sourcePicker" type="file" hidden accept="video/*,.mkv,.m4v,.ts" @change="pick($event, 'source')" />
        <input ref="imagePicker" type="file" hidden multiple accept="image/jpeg,image/png,image/webp" @change="pick($event, 'images')" />
        <button type="button" class="upload" :class="{ dragging: dragging === 'source', loaded: project.source }"
          :disabled="busy || reviewing" @click="project.shots.length ? emit('preview') : sourcePicker?.click()"
          @dragover.prevent="drag('source')" @dragleave="dragging = undefined" @drop.prevent="drop($event, 'source')">
          <mediaView v-if="project.shots.length" :path="project.shots[0].image" label="" />
          <span v-else class="icon"><studioIcon name="film" /></span>
          <span class="caption">
            <strong>{{ project.source ? '参考视频' : '上传参考视频' }}</strong>
            <small v-if="project.shots.length">{{ project.shots.length }} 个镜头 · {{ Number(project.duration.toFixed(2)) }} 秒</small>
            <small v-else>{{ project.source ? "重新选择视频" : "点击或拖入视频 · 最多 " + maxMb + " MB" }}</small>
          </span>
          <studioIcon :name="project.shots.length ? 'video' : project.source ? 'upload' : 'plus'" />
        </button>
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
        <div v-for="(item, index) in brief.images" :key="item.path" class="asset">
          <mediaView :path="item.path" :label="item.name" />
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
      <div class="inputBox">
        <label :for="requestId">{{ reviewing ? "继续调整方案" : "你想怎么改？" }}</label>
        <el-input :id="requestId" v-model="brief.request" type="textarea" :rows="3" resize="none" :maxlength="maxBriefLength"
          :disabled="busy" @input="!reviewing && emit('change', true)" @blur="emit('flush')" @keydown="shortcut" />
        <div class="row">
          <span class="limit">{{ brief.request.length }} / {{ maxBriefLength }}</span>
          <el-button ref="submitButton" type="primary" :disabled="busy || disabled || !brief.images.every(item => item.name.trim())"
            @click="emit('submit')">
            {{ submitLabel }}<studioIcon name="send" />
          </el-button>
        </div>
      </div>
      <div class="hint" role="status"><slot name="hint" /></div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref, useId, watch } from "vue";
import { ElButton, ElInput } from "element-plus";
import { usePanel } from "@toonflow/panel-scaffold/runtime";
import { maxBriefImages, maxBriefLength, maxProjectNameLength, type Manifest, type RemakeBrief } from "./projects";
import mediaView from "./mediaView.vue";
import studioIcon from "./studioIcon.vue";

type UploadKind = "source" | "images";
const props = defineProps<{
  brief: RemakeBrief; project: Manifest; busy: boolean; disabled: boolean;
  submitLabel: string; reviewing?: boolean; selecting?: boolean;
}>();
const emit = defineEmits<{
  change: [typing?: boolean]; flush: []; submit: []; files: [kind: UploadKind, files: File[]]; preview: [];
}>();
const { media } = usePanel();
const maxMb = (media?.maxSourceBytes ?? 100 * 1024 * 1024) / 1024 / 1024;
const sourcePicker = ref<HTMLInputElement>();
const imagePicker = ref<HTMLInputElement>();
const dragging = ref<UploadKind>();
const submitButton = ref<InstanceType<typeof ElButton>>();
const requestId = useId();
const scrollArea = ref<HTMLElement>();
const uploads = ref<HTMLElement>();

watch(() => props.selecting, () => scrollArea.value?.scrollTo({ top: 0 }), { flush: "post" });
watch(() => props.brief.images.length, (count, old) => {
  const box = scrollArea.value;
  if (!box || count <= old || props.selecting || !uploads.value) return;
  const overflow = uploads.value.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom;
  if (overflow > 0) box.scrollBy({ top: overflow + 8 });
}, { flush: "post" });

function canUpload(kind: UploadKind) {
  return !props.busy && (!props.reviewing || kind === "images") && !(kind === "source" && props.project.shots.length);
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

function shortcut(event: Event | KeyboardEvent) {
  if (!(event instanceof KeyboardEvent) || event.key !== "Enter" || event.isComposing || event.shiftKey || event.altKey || event.repeat) return;
  event.preventDefault();
  submitButton.value?.$el.click();
}

function scrollLatest() {
  const box = scrollArea.value;
  if (box) box.scrollTop = box.scrollHeight;
}

defineExpose({ scrollLatest });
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
        .mediaView { width: 64px; height: 64px; border-radius: var(--ui-radius); object-fit: contain; }
        .row { margin-bottom: 4px; font-size: 13px; }
      }
    }
  }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .message {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
    padding: 14px 20px 18px;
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
  }
  @container studio (max-width: 650px) {
    .materials {
      flex: none;
      min-height: 0;
      max-height: 40dvh;
      padding: 0 10px 10px;
      header { padding-block: 8px; }
      .uploads {
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
        .upload {
          min-height: 56px;
          gap: 8px;
          padding: 6px 8px;
          .icon, .mediaView { width: 36px; height: 36px; }
          .caption { gap: 2px; }
        }
        .asset { grid-column: 1 / -1; }
      }
    }
    .message {
      order: 1;
      position: sticky;
      bottom: 0;
      z-index: 3;
      flex: none;
      gap: 5px;
      padding: 8px 10px max(8px, env(safe-area-inset-bottom));
      background: var(--el-bg-color);
      border-top: 1px solid var(--el-border-color-lighter);
      .inputBox {
        padding: 8px 10px;
        :deep(.el-textarea__inner) { height: 3.8em; padding: 4px 0; }
      }
      .hint { max-height: 4.8em; overflow: auto; }
    }
  }
  @container studio (max-width: 480px) {
    .materials .uploads .upload > svg { display: none; }
  }
  @container desk (max-width: 650px) and (max-height: 570px) {
    .message .inputBox {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      column-gap: 8px;
      .row {
        grid-area: 1 / 2 / 3 / 3;
        flex-direction: column;
        justify-content: space-between;
        align-items: flex-end;
      }
      :deep(.el-textarea__inner) { height: 3.6em; padding-block: 2px; }
      .el-button { padding-inline: 8px; }
    }
  }
  @container desk (max-height: 390px) {
    .message { position: static; }
  }
}
</style>
