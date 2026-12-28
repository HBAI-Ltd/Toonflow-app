<template>
  <section class="clipBlock">
    <header>
      <span class="clipLabel">
        <studioIcon name="video" />成片
        <button type="button" class="duration" :disabled="clipBusy(ctx, clip, 'edit')" title="点击修改片段时长"
          :aria-label="'编辑时长，当前 ' + clip.duration + ' 秒'" @click="emit('duration')">
          {{ clip.duration }}s <studioIcon name="edit" />
        </button>
      </span>
      <div class="clipActions">
        <el-button size="small" @click="openHistory">历史版本</el-button>
        <el-button v-if="media?.path" size="small" type="primary" @click="download(media.path)">下载</el-button>
        <el-button size="small" type="primary" plain :loading="generating"
          :disabled="busy || (!media?.pending && !clip.prompt.trim())" @click="generate">
          {{ queued ? "排队中" : media?.pending && !generating ? "查询进度" : media?.path ? "重新生成" : "生成视频" }}
        </el-button>
      </div>
    </header>
    <div class="blockMedia">
      <span v-if="generating" role="status">{{ queued ? "排队中…" : "生成中…" }}</span>
      <span v-else-if="media?.error" role="alert" class="clipError">{{ media.error }}</span>
      <clipMedia v-if="media?.path" :ctx="ctx" :path="media.path" :label="title" :active="active" @play="preview = current" />
      <span v-else-if="!generating && !media?.error">{{ media?.pending ? "等待确认生成结果" : "暂无成片" }}</span>
    </div>
  </section>
  <el-dialog class="dramaEditorDialog" v-if="active && historyVisible" v-model="historyVisible" :title="'历史版本 · 片段 ' + (clipIndex + 1)" width="min(94vw, max(900px, 70vw))"
    alignCenter appendToBody destroyOnClose>
    <div v-if="history.length || media?.pending" ref="historyGrid" class="historyGrid" role="group" aria-label="历史版本">
      <div v-for="(item, index) in versions" :key="item.path || item.taskId" class="historyItem"
        :class="{ selected: item.path && selected === item.path }" @click="item.path && (selected = item.path)">
        <div class="historyCover">
          <clipMedia v-if="item.path" :ctx="ctx" :path="item.path" :label="'版本 ' + versionNumber(index)"
            :active="active && historyVisible" @play="preview = item" />
          <span v-else class="failed" :title="item.error">生成失败 <small>{{ item.error }}</small></span>
          <el-tag v-if="item.path && item.path === media?.path" type="success" effect="dark" size="small">当前版本</el-tag>
          <studioIcon v-if="item.path && selected === item.path" name="check" />
        </div>
        <button type="button" class="historyMeta" :disabled="!item.path" :aria-pressed="!!item.path && selected === item.path">
          <span>版本 v{{ versionNumber(index) }}</span>
          <time>{{ new Date(item.createdAt).toLocaleString() }}</time>
        </button>
      </div>
      <div v-if="page === 1 && media?.pending" class="historyItem pending">
        <div class="historyCover">{{ queued ? "排队中" : generating ? "生成中" : "待查询" }}</div>
        <time>{{ new Date(media.pending.createdAt).toLocaleString() }}</time>
      </div>
    </div>
    <div v-else class="historyEmpty">暂无历史版本</div>
    <template #footer>
      <div class="historyFooter">
        <el-button v-if="selection" link type="primary" title="定位已选版本" @click="reveal(selection)">
          <studioIcon name="locate" />已选 v{{ history.length - history.indexOf(selection) }}
        </el-button>
        <el-pagination v-if="history.length > pageSize" v-model:currentPage="page" :total="history.length"
          :pageSize="pageSize" :pagerCount="5" size="small" layout="prev, pager, next" aria-label="历史版本分页" />
        <el-button @click="historyVisible = false">取消</el-button>
        <el-button type="primary" :disabled="busy || !selection || selected === media?.path" @click="choose">应用此版本</el-button>
      </div>
    </template>
  </el-dialog>
  <el-dialog class="dramaEditorDialog" v-if="active && preview?.path" :modelValue="true" :title="previewTitle" width="min(94vw, max(760px, 60vw))"
    alignCenter appendToBody destroyOnClose @close="preview = undefined">
    <clipMedia ref="player" class="preview" :ctx="ctx" :path="preview.path" :label="title" :active="active" preview autoplay />
    <details class="details">
      <summary>{{ [preview.model, preview.duration + " 秒", preview.resolution, preview.ratio].filter(Boolean).join(" · ") }}</summary>
      <p tabindex="0">{{ preview.prompt }}</p>
    </details>
    <template #footer>
      <el-button @click="capture">保存截图</el-button>
      <el-button @click="download(preview.path)">下载</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, watch } from "vue";
import { ElButton, ElDialog, ElPagination, ElTag } from "element-plus";
import { useAssetPage } from "./assetLists";
import { notify } from "./notify";
import { videoModelHint, type Clip, type Episode, type StudioContext } from "./studioTypes";
import { clipBusy } from "./studioSession";
import { clipFileName, confirmVideos, saveFrame, selectVersion, type ClipMedia } from "./video";
import clipMedia from "./clipMedia.vue";
import studioIcon from "./studioIcon.vue";

const props = defineProps<{ ctx: StudioContext; episode: Episode; clip: Clip; active: boolean }>();
const emit = defineEmits<{ duration: [] }>();
const player = ref<InstanceType<typeof clipMedia>>();
const historyVisible = ref(false);
const preview = shallowRef<ClipMedia["history"][number]>();
const selected = ref<string>();
const applying = ref(false);
const generating = computed(() => !applying.value && props.ctx.jobs.video.has(props.clip));
const queued = computed(() => props.ctx.jobs.video.get(props.clip)?.queued?.has(props.clip));
const busy = computed(() => clipBusy(props.ctx, props.clip, "video"));
const media = computed(() => props.clip.media);
const history = computed(() => media.value?.history ?? []);
const pageSize = 12;
const { list: historyGrid, page, items: versions, reveal } = useAssetPage(history, pageSize);
const selection = computed(() => selected.value ? history.value.find(item => item.path === selected.value) : undefined);
const current = computed(() => history.value.find(item => item.path === media.value?.path));
const clipIndex = computed(() => props.episode.clips.indexOf(props.clip));
const title = computed(() => props.episode.name + " · 第" + String(clipIndex.value + 1).padStart(2, "0") + "个片段");
const previewTitle = computed(() => {
  const index = history.value.findIndex(item => item.path === preview.value?.path);
  return index < 0 ? title.value : title.value + " · 版本 v" + (history.value.length - index);
});

function versionNumber(index: number) {
  return history.value.length - (page.value - 1) * pageSize - index;
}

watch(() => props.active, active => {
  if (!active) {
    historyVisible.value = false;
    preview.value = undefined;
  }
});

function openHistory() {
  selected.value = media.value?.path;
  page.value = 1;
  historyVisible.value = true;
  void reveal(selection.value);
}

async function generate() {
  const { ctx, episode, clip } = props;
  if (!clip.media?.pending && !ctx.models.video) return notify("warning", videoModelHint);
  await ctx.run(async job => {
    const generate = await confirmVideos(job, episode, [clip]);
    if (generate) await generate(clip);
  }, { clips: [clip], kind: "video" });
}

async function choose() {
  const { ctx, episode, clip } = props;
  const path = selected.value;
  if (!path || !selection.value || path === media.value?.path || busy.value) return;
  applying.value = true;
  try {
    await ctx.run(async job => {
      await selectVersion(job, episode, clip, path);
      historyVisible.value = false;
      notify("success", "应用成功");
    }, { clips: [clip], kind: "video" });
  } finally {
    applying.value = false;
  }
}

function download(path: string) {
  const { ctx, episode } = props;
  const index = clipIndex.value;
  void ctx.run(async job => {
    const name = clipFileName(index, path, episode.name);
    if (await job.files.saveAs(path, name, job.signal)) notify("success", "下载完成");
  }, "independent");
}

function capture() {
  const video = player.value?.pauseFrame();
  const name = title.value;
  void props.ctx.run(async job => {
    await saveFrame(job, video, name);
    notify("success", "已保存到截图库");
  }, "independent");
}
</script>

<style scoped lang="scss">
.clipBlock {
  .clipLabel {
    .duration {
      display: inline-flex; align-items: center; gap: 4px;
      min-height: 24px; padding: 2px 7px; border: 0; border-radius: var(--ui-radius-small); cursor: pointer;
      color: var(--el-text-color-regular); background: var(--el-fill-color-light);
      font: inherit; font-size: 12px; font-weight: 500; font-variant-numeric: tabular-nums;
      svg { color: var(--el-text-color-secondary); }
      &:enabled:hover, &:focus-visible {
        color: var(--el-color-primary); background: var(--el-color-primary-light-9);
        svg { color: inherit; }
      }
      &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 1px; }
      &:disabled { color: var(--el-text-color-secondary); cursor: default; }
      @media (any-pointer: coarse) { min-height: 32px; }
    }
  }
}
.historyGrid {
  display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); grid-auto-rows: max-content;
  gap: 12px; height: calc(var(--appContentHeight, 100dvh) * 0.64); padding: 2px; overflow: auto;
  .historyItem {
    position: relative;
    display: flex; flex-direction: column; gap: 8px;
    padding: 8px; cursor: pointer;
    border: 1px solid var(--el-border-color-lighter); border-radius: var(--ui-radius-large);
    background: var(--el-fill-color-lighter);
    &.pending { order: -1; cursor: default; }
    &:hover { border-color: var(--el-color-primary-light-5); }
    &.selected { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
    .historyCover {
      position: relative; display: grid; place-items: center;
      aspect-ratio: 16 / 9; border-radius: var(--ui-radius); overflow: hidden;
      color: var(--el-text-color-secondary); background: var(--el-fill-color-light);
      .clipMedia { position: absolute; inset: 0; }
      .failed {
        padding: 8px; text-align: center; color: var(--el-color-danger);
        small {
          display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;
          margin-top: 4px; overflow: hidden; overflow-wrap: anywhere;
          font-size: 12px; line-height: 1.4; color: var(--el-text-color-regular);
        }
      }
      .el-tag { position: absolute; top: 8px; left: 8px; pointer-events: none; }
      > svg {
        position: absolute; top: 8px; right: 8px; pointer-events: none;
        padding: 3px; border-radius: 50%; background: var(--el-color-primary); color: #fff;
      }
    }
    .historyMeta {
      display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 4px;
      padding: 0; border: 0; font: inherit; font-size: 13px; color: inherit; background: transparent; cursor: pointer;
    }
    time { font-size: 12px; color: var(--el-text-color-secondary); font-variant-numeric: tabular-nums; }
  }
  @media (max-width: 900px) { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  @media (max-width: 610px) { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  @media (max-width: 380px) { grid-template-columns: minmax(0, 1fr); }
}
.historyFooter {
  display: flex; align-items: center; gap: 8px; justify-content: flex-end; flex-wrap: wrap;
  .el-button { margin: 0; }
  .el-button.is-link { margin-inline-end: auto; svg { margin-inline-end: 4px; } }
  .el-pagination { margin-inline-end: auto; }
  @media (max-width: 660px) {
    .el-pagination { order: -1; width: 100%; justify-content: center; overflow-x: auto; }
  }
}
.historyEmpty { display: grid; place-items: center; min-height: 240px; color: var(--el-text-color-secondary); }
.preview { height: min(calc(var(--appContentHeight, 100dvh) * 0.62), 650px); border-radius: var(--ui-radius-large); }
.details {
  margin-top: 12px; color: var(--el-text-color-secondary); font-size: 13px;
  summary { cursor: pointer; line-height: 1.5; overflow-wrap: anywhere; }
  p {
    margin: 8px 0 0; padding: 12px; border-radius: var(--ui-radius); background: var(--el-fill-color-lighter);
    max-height: max(72px, calc(var(--appContentHeight, 100dvh) * 0.12)); overflow: auto;
    white-space: pre-wrap; overflow-wrap: anywhere; color: var(--el-text-color-regular); line-height: 1.7;
  }
}
</style>
