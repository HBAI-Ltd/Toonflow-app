<template>
  <el-button class="historyTrigger" :icon="IconHistory" :disabled="disabled" text title="历史记录" aria-label="历史记录" @click.stop="visible = true">历史记录</el-button>
  <el-dialog v-model="visible" :title="`${mediaType === 'image' ? '图片' : mediaType === 'audio' ? '音频' : '视频'}历史记录`" width="min(760px, calc(100vw - 32px))" appendToBody destroyOnClose>
    <div v-loading="loading" class="mediaHistory nodrag nopan nowheel" @pointerdown.stop @mousedown.stop @dblclick.stop @keydown.stop>
      <details v-if="notice?.failures.value.length" class="failedHistory">
        <summary>本次打开期间的失败记录（{{ notice.failures.value.length }}）</summary>
        <p v-for="item in notice.failures.value" :key="item.taskId">
          {{ item.message }}
          <small>任务编号 {{ item.taskId }}</small>
        </p>
      </details>
      <el-alert v-if="loadError" :title="loadError" type="error" :closable="false" />
      <el-empty v-else-if="!loading && !items.length" description="暂无可用的历史文件" />
      <template v-else-if="items.length">
        <div class="historyContent">
          <div ref="historyList" class="historyList" aria-label="历史文件">
            <button
              v-for="item in pageItems"
              :key="item.url"
              type="button"
              class="historyItem"
              :class="{ selected: selected?.url === item.url }"
              :aria-pressed="selected?.url === item.url"
              :title="item.url"
              @click="selected = item">
              <img v-if="thumbnails.get(item.url) && !missing.has(item.url)" class="thumbnail" :src="thumbnails.get(item.url)" alt="" loading="lazy" draggable="false" @error="missing.add(item.url)" />
              <mediaChoicePreview v-else class="thumbnail" :media="item" />
              <span class="fileInfo">
                <span class="fileName">{{ item.url.split('/').at(-1) }}</span>
                <span v-if="item.url === current?.url.replaceAll('\\', '/')" class="currentLabel">当前结果</span>
              </span>
            </button>
          </div>
          <div class="historyPreview" v-loading="!!selected && !previewError && (mediaType === 'image' ? !previewReady : !previewUrl)" :aria-busy="preparingPreview">
            <el-alert v-if="previewError" :title="previewError" type="error" :closable="false" />
            <img v-else-if="mediaSrc && mediaType === 'image'" :src="mediaSrc" alt="历史图片预览" @load="readPreview" @error="previewFailed" />
            <audio v-else-if="mediaSrc && mediaType === 'audio'" :key="mediaSrc" :src="mediaSrc" controls preload="metadata"
              aria-label="历史音频预览" @loadedmetadata="readPreview" @error="previewFailed" />
            <component :is="videoPlayer" v-else-if="mediaType === 'video' && previewUrl && videoPlayer" class="historyPlayer" :src="previewUrl" readOnly label="历史视频预览" @ready="setVideoReady" />
          </div>
        </div>
        <el-pagination v-model:currentPage="page" :pageSize="pageSize" :total="items.length" layout="prev, pager, next" hideOnSinglePage />
      </template>
    </div>
    <template #footer>
      <el-button @click="visible = false">关闭</el-button>
      <el-button type="primary" :disabled="disabled || loading || !selected || !previewUrl || !previewReady || !!previewError" @click="selectOutput">设为当前结果</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, inject, ref, watch, type Component } from "vue";
import { useNode } from "@vue-flow/core";
import { ElAlert, ElButton, ElDialog, ElEmpty, ElLoading, ElPagination } from "element-plus";
import { IconHistory } from "@tabler/icons-vue";
import { useNodeFiles } from "@toonflow/nodes-scaffold/workspaceFiles";
import type { NodeMediaValue } from "@toonflow/nodes-scaffold/values";
import { useMediaPreview } from "../mediaPreview";
import { generationNoticeKey } from "../generationChanges";
import { getMediaMimeType, isThumbnailName, thumbnailKind, thumbnailSizes } from "../mediaTypes";
import mediaChoicePreview from "./mediaChoicePreview.vue";

const props = defineProps<{ mediaType: "image" | "video" | "audio"; current?: NodeMediaValue; disabled?: boolean }>();
const emit = defineEmits<{ select: [value: NodeMediaValue] }>();
const vLoading = ElLoading.directive;
const { id } = useNode();
const files = useNodeFiles();
const notice = inject(generationNoticeKey, undefined);
const visible = ref(false);
const loading = ref(false);
const loadError = ref("");
const previewReadError = ref("");
const previewReady = ref(false);
const items = ref<NodeMediaValue[]>([]);
const selected = ref<NodeMediaValue>();
const historyList = ref<HTMLElement>();
const page = ref(1);
const pageSize = 20;
const pageItems = computed(() => items.value.slice((page.value - 1) * pageSize, page.value * pageSize));
watch([historyList, page], ([list]) => {
  if (!list) return;
  const selected = list.querySelector(".historyItem.selected");
  if (selected) selected.scrollIntoView({ block: "nearest", inline: "nearest" });
  else list.scrollTo(0, 0);
}, { flush: "post" });
const missing = ref(new Set<string>());
const thumbnails = computed(() => {
  const urls = new Map<string, string>();
  if (!visible.value || !pageItems.value.length) return urls;
  const workspace = files.getWorkspaceFiles();
  for (const { url } of pageItems.value) {
    if (workspace.thumbnailUrl && thumbnailKind(url)) urls.set(url, workspace.thumbnailUrl(url, thumbnailSizes[0]!));
  }
  return urls;
});
const previewFile = computed(() => visible.value ? selected.value : undefined);
watch(previewFile, () => { previewReadError.value = ""; }, { flush: "sync" });
// ACT: 目录列表仅保存路径，每页显示 20 条，按需加载缩略图和选中预览。
const previewUrl = files.useFileUrl(previewFile, () => { previewReadError.value = "历史文件读取失败，文件可能已被移动或删除"; });
const { src: mediaSrc, preparing: preparingPreview, error: mediaError, handleError, handleLoaded } = useMediaPreview(previewUrl, () => props.mediaType);
const previewError = computed(() => previewReadError.value || mediaError.value);
watch([previewFile, mediaSrc], () => { previewReady.value = false; }, { flush: "sync" });

watch(() => props.disabled, disabled => { if (disabled) visible.value = false; });
watch(visible, async (open, _previous, onCleanup) => {
  let cancelled = false;
  onCleanup(() => { cancelled = true; });
  items.value = [];
  missing.value.clear();
  selected.value = undefined;
  loadError.value = "";
  page.value = 1;
  if (!open) return;
  loading.value = true;
  try {
    const { entries } = await files.getWorkspaceFiles().list(`assets/${id}`).catch((error: { response?: { data?: { data?: { code?: string } } } }) => {
      if (error.response?.data?.data?.code !== "ENOENT") throw error;
      return { entries: [] };
    });
    if (cancelled) return;
    const results = new Map<string, NodeMediaValue>();
    for (const entry of entries) {
      const mimeType = getMediaMimeType({ name: entry.name, type: "" });
      // 同目录里的缩略图不是生成结果。
      if (entry.type === "file" && mimeType?.startsWith(`${props.mediaType}/`) && !isThumbnailName(entry.name)) {
        const url = entry.path.replaceAll("\\", "/");
        results.set(url, { url, mimeType });
      }
    }
    // ACT: 副本使用新 ID，但当前结果仍可能引用原节点文件；只补当前结果，不继承原目录的全部历史。
    const current = props.current && { ...props.current, url: props.current.url.replaceAll("\\", "/") };
    if (current) results.set(current.url, current);
    items.value = [...results.values()].sort((left, right) => left.url.localeCompare(right.url, "zh-CN", { numeric: true }));
    selected.value = current ?? items.value[0];
    page.value = Math.floor(Math.max(0, items.value.findIndex(item => item.url === selected.value?.url)) / pageSize) + 1;
  } catch (error) {
    if (!cancelled) {
      const message = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
      loadError.value = message || (error instanceof Error ? error.message : "历史记录读取失败");
    }
  } finally {
    if (!cancelled) loading.value = false;
  }
});

function readPreview(event: Event) {
  previewReady.value = handleLoaded(event);
}

function previewFailed(event: Event) {
  previewReady.value = false;
  handleError(event);
}

// 共享包不依赖节点插件：播放器由用到历史记录的节点在入口 provide("videoPlayer") 提供，兼容预览和加载失败的提示也由播放器负责，这里只记录是否可以播放。
const videoPlayer = inject<Component | undefined>("videoPlayer", undefined);
function setVideoReady(ready: boolean) {
  previewReady.value = ready;
}

function selectOutput() {
  if (props.disabled || loading.value || !selected.value || !previewUrl.value || !previewReady.value || previewError.value) return;
  emit("select", { ...selected.value });
  visible.value = false;
}
</script>

<style scoped lang="scss">
.historyTrigger { order: -1; }
.mediaHistory {
  .failedHistory {
    max-height: 20dvh;
    overflow: auto;
    margin-bottom: 10px;
    overflow-wrap: anywhere;
    summary { cursor: pointer; }
    small { display: block; margin-top: 4px; color: var(--el-text-color-secondary); }
  }
  min-height: 300px;

  .historyContent {
    display: grid;
    grid-template-columns: minmax(140px, 1fr) minmax(0, 2fr);
    gap: 16px;

    .historyList {
      height: 360px;
      overflow: auto;

      .historyItem {
        display: flex;
        align-items: center;
        gap: 8px;
        width: 100%;
        padding: 10px;
        border: 1px solid transparent;
        border-radius: var(--el-border-radius-base);
        background: transparent;
        color: var(--el-text-color-primary);
        font: inherit;
        text-align: left;
        cursor: pointer;

        &:hover { background: var(--el-fill-color-light); }
        &.selected { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
        &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
        .thumbnail { flex: none; width: 64px; height: 48px; object-fit: contain; border-radius: var(--el-border-radius-small); background: var(--el-fill-color-light); }
        .fileInfo { min-width: 0; }
        .fileName { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .currentLabel { color: var(--el-color-primary); font-size: 12px; }
      }
    }

    .historyPreview {
      display: grid;
      place-items: center;
      height: 360px;
      min-width: 0;
      background: var(--el-fill-color-light);
      border-radius: var(--el-border-radius-base);

      img { width: 100%; max-height: 360px; object-fit: contain; }
      // 播放器撑满预览区，留边处露出预览区的底色。
      .historyPlayer { --nodeMediaHeight: 100%; background: transparent; cursor: default; }
      audio { max-width: 100%; }
    }

    @media (max-width: 540px) {
      grid-template-columns: minmax(0, 1fr);
      .historyPreview { height: 36dvh; grid-row: 1; img { max-height: 36dvh; } }
      .historyList { display: flex; height: auto; .historyItem { flex: 0 0 112px; flex-direction: column; padding: 6px; .fileInfo { width: 100%; } } }
    }
  }

  .el-pagination { justify-content: center; margin-top: 16px; }
}
</style>
