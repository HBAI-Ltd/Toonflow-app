<template>
  <section class="dramaWorkspace" :aria-label="docs.manifest.name">
    <header class="toolbar">
      <el-button type="primary" @click="importing = true">
        <studioIcon name="upload" />上传剧本
      </el-button>
      <el-button class="modelToggle" :aria-expanded="!modelsCollapsed" :title="modelsCollapsed ? '展开模型选择' : '收起模型选择'"
        @click="modelsCollapsed = !modelsCollapsed">
        <studioIcon name="options" />模型
      </el-button>
      <modelStrip :session="session" :class="{ collapsed: modelsCollapsed }" />
      <nav class="toolGroup" aria-label="项目资源">
        <el-button v-for="item in groups" :key="item.tab" text :aria-label="item.name + '资产池'" :title="item.name + '资产池'" :aria-pressed="tab === item.tab" @click="tab = item.tab">
          <studioIcon :name="item.tab" /><span class="resourceName">{{ item.name }}<span class="poolSuffix">资产池</span></span>
        </el-button>
        <span class="divider"></span>
        <el-button text title="截图" aria-label="截图" @click="screens = true"><studioIcon name="camera" /><span class="resourceName">截图</span></el-button>
      </nav>
    </header>
    <div v-if="(showTask || pendingCount) && !reviews.length" class="notice" role="status">
      <span>{{ [showTask && jobStatus, pendingCount && "有 " + pendingCount + " 个媒体任务尚未确认结果"].filter(Boolean).join(" · ") }}</span>
      <el-button v-if="pendingCount" text type="primary" @click="resume">恢复查询</el-button>
      <el-button v-if="showTask" text :disabled="ctx.signal.aborted" title="停止全部剧集和片段任务" @click="ctx.stop">停止</el-button>
    </div>
    <div class="mainArea">
      <aside class="episodeMenu" :class="{ searchable: ctx.episodes.length > 8 }" aria-label="剧集列表">
        <div class="batch">
          <el-button v-if="!episode && ctx.imageJobs.size" @click="ctx.stopImages">停止生图 ({{ ctx.imageJobs.size }})</el-button>
          <el-button v-else :disabled="!availableEpisodes.length" title="运行全部可用剧集，不限当前页" @click="run()">
            <studioIcon name="power" />批量运行<span v-if="ctx.episodes.length > 8"> ({{ availableEpisodes.length }})</span>
          </el-button>
        </div>
        <h2><studioIcon name="list" />剧集列表 <span>{{ ctx.episodes.length }}</span></h2>
        <el-select-v2 v-if="ctx.episodes.length > 8" class="episodeJump" :options="episodeOptions" filterable defaultFirstOption
          :fitInputWidth="240" placeholder="定位剧集" noMatchText="未找到剧集" aria-label="按集名或编号定位" @change="locateEpisode" />
        <div ref="episodeList" class="episodeList">
          <div v-if="!ctx.episodes.length" class="episodeEmpty"><projectIcon />暂无剧集<small>请先上传剧本</small></div>
          <div v-for="item in visibleEpisodes" :key="item.id" class="episodeItem" :class="{ current: selected === item.id }"
            @focusin="revealEpisode" @click="revealEpisode">
            <button type="button" class="selectEpisode" :aria-current="selected === item.id" :title="item.name" @click="selected = item.id">
              <span class="title">{{ item.name }}</span>
            </button>
            <span v-if="item.error && !ctx.running.has(item)" class="statusError" :title="item.error" aria-label="运行失败">!</span>
            <el-button class="episodeAction" text :aria-label="(ctx.running.has(item) ? '正在运行 ' : '运行剧集 ') + item.name"
              :title="ctx.running.has(item) ? '正在运行' : '运行剧集'" :loading="ctx.running.has(item)" :disabled="locked(item)" @click="run(item)">
              <template #icon><studioIcon name="play" /></template>
            </el-button>
            <el-popconfirm :title="'确定删除剧集「' + item.name + '」吗？剧集文件和素材会保留。'" width="260"
              confirmButtonText="删除" cancelButtonText="取消" confirmButtonType="danger" :disabled="locked(item)" @confirm="removeEpisode(item)">
              <template #reference>
                <el-button class="episodeAction remove" text :aria-label="'删除剧集 ' + item.name" title="删除剧集" :disabled="locked(item)">
                  <template #icon><studioIcon name="trash" /></template>
                </el-button>
              </template>
            </el-popconfirm>
          </div>
        </div>
        <el-pagination v-if="ctx.episodes.length > pageSize" class="episodePages" v-model:currentPage="page" size="small"
          :pageSize="pageSize" :total="ctx.episodes.length" layout="prev, slot, next" aria-label="剧集列表分页">
          <span>{{ page }} / {{ Math.ceil(ctx.episodes.length / pageSize) }}</span>
        </el-pagination>
      </aside>
      <div v-if="!episode" class="empty">
        <projectIcon />
        <h2>{{ ctx.episodes.length ? '请选择剧集' : '暂无剧集' }}</h2>
        <p>{{ ctx.episodes.length ? '从剧集列表中选择要编辑的剧集' : '请点击顶部「上传剧本」添加剧集' }}</p>
      </div>
      <div v-else :key="episode.id" class="workArea">
        <section class="overview">
          <h2><studioIcon class="sectionIcon" name="summary" />{{ episode.name }}</h2>
          <div class="summary">
            <button type="button" class="scriptContent" title="编辑剧本" aria-label="编辑剧本" :disabled="ctx.busy || ctx.running.has(episode)" @click="editing = true">
              <span>{{ episode.content }}</span>
            </button>
            <div class="assetsBlock">
              <episodeAssets :ctx="ctx" :episode="episode" />
            </div>
          </div>
          <p v-if="episode.error && !ctx.running.has(episode)" role="alert" class="error">{{ episode.error }}</p>
        </section>
        <clipList :ctx="ctx" :active="active" :episode="episode" />
        <episodeEditor v-if="editing" :ctx="ctx" :episode="episode" @closed="editing = false" />
      </div>
    </div>
    <assetPool v-if="tab" :ctx="ctx" :episode="episode" :tab="tab" @closed="tab = undefined" />
    <screenshotBox v-if="screens" :ctx="ctx" @closed="screens = false" />
    <scriptImport v-if="importing" :importEpisodes="importEpisodes" :parseRule="parseRule" @closed="importing = false" />
    <generationConfirmation v-if="active && reviews[0]" :key="reviews[0].id" :review="reviews[0]" :ai="ctx.ai" />
  </section>
</template>

<script setup lang="ts">
import { computed, ref, shallowReactive, watch } from "vue";
import { ElButton, ElPagination, ElPopconfirm, ElSelectV2 } from "element-plus";
import { useAssetPage } from "./assetLists";
import { notify } from "./notify";
import projectIcon from "./projectIcon.vue";
import studioIcon from "./studioIcon.vue";
import scriptImport from "./scriptImport.vue";
import modelStrip from "./modelStrip.vue";
import generationConfirmation from "./generationConfirmation.vue";
import assetPool from "./assetPool.vue";
import episodeAssets from "./episodeAssets.vue";
import episodeEditor from "./episodeEditor.vue";
import screenshotBox from "./screenshotBox.vue";
import clipList from "./clipList.vue";
import { allAssets, resumeImages, type AssetTab } from "./assets";
import { resumeVideos } from "./video";
import { runEpisodes, needsRerun } from "./storyboard";
import { episodeBusy, errorText, type Session } from "./studioSession";
import { textModelHint, videoModelHint, type Episode } from "./studioTypes";

const props = defineProps<{ session: Session; active: boolean }>();
const { docs, ctx, reviews } = props.session;
const modelsCollapsed = ref(false);
const selected = ref(ctx.episodes[0]?.id);
const episode = computed(() => ctx.episodes.find(item => item.id === selected.value));
const pageSize = 30;
const { list: episodeList, page, items: visibleEpisodes, reveal } = useAssetPage(computed(() => ctx.episodes), pageSize);
const episodeOptions = computed(() => ctx.episodes.map((item, index) => ({ value: item.id, label: (index + 1) + " · " + item.name })));

function locateEpisode(id: string) {
  selected.value = id;
  void reveal(episode.value);
}

const groups = [{ tab: "characters", name: "人物" }, { tab: "scenes", name: "场景" }, { tab: "props", name: "道具" }] as const;
function locked(item: Episode) {
  return episodeBusy(ctx, item) || item.clips.some(clip => clip.media?.pending);
}
const availableEpisodes = computed(() => [...ctx.running.values()].some(job => job.batch)
  ? [] : ctx.episodes.filter(item => !locked(item)));
const pendingVideos = computed(() => ctx.episodes.flatMap(item => ctx.running.has(item) ? []
  : item.clips.filter(clip => clip.media?.pending && !ctx.jobs.video.has(clip))));
const pendingCount = computed(() => allAssets(ctx.pool).filter(item => item.imageTaskId && !ctx.imageJobs.has(item.id)).length
  + pendingVideos.value.length);
const tab = ref<AssetTab>();
const screens = ref(false);
const importing = ref(false);
const editing = ref(false);
const progress = shallowReactive(new Map<Episode, string>());
const showTask = ref(false);
watch(() => !!(ctx.running.size || ctx.jobs.prompt.size || ctx.jobs.video.size), (busy, _, onCleanup) => {
  showTask.value = false;
  if (!busy) return;
  const timer = setTimeout(() => { showTask.value = true; }, 350);
  onCleanup(() => clearTimeout(timer));
});
const jobStatus = computed(() => {
  const count = ctx.jobs.prompt.size + ctx.jobs.video.size;
  const current = episode.value && progress.has(episode.value) ? episode.value : progress.keys().next().value ?? ctx.running.keys().next().value;
  const stage = current && (progress.get(current) || (ctx.running.get(current)?.kind === "split" ? "正在拆分剧本" : "等待运行"));
  return [current && current.name + " · " + stage, count && "剩余 " + count + " 个片段任务"].filter(Boolean).join(" · ");
});

function revealEpisode(event: FocusEvent | MouseEvent) {
  // 指针按下时先不移动按钮，等点击完成后再把整行移入视口。
  if (event.type === "focusin" && !(event.target as HTMLElement).matches(":focus-visible")) return;
  const item = event.currentTarget as HTMLElement;
  const list = item.parentElement;
  if (list && list.scrollWidth > list.clientWidth) item.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function resume() {
  if (ctx.busy || ctx.signal.aborted) return;
  void resumeImages(ctx);
  const clips = pendingVideos.value;
  if (!clips.length) return;
  return ctx.run(async job => {
    const errors: string[] = [];
    for (const item of ctx.episodes) {
      job.signal.throwIfAborted();
      try { await resumeVideos(job, item, clips); }
      catch (cause) { errors.push(errorText(cause)); }
    }
    if (errors.length) throw new Error(errors.join("，"));
  }, { kind: "video", clips });
}

async function run(item?: Episode) {
  const episodes = item ? [item] : availableEpisodes.value;
  if (!episodes.length || episodes.some(locked)) return;
  if (!ctx.models.prompt) return notify("warning", textModelHint);
  if (!ctx.models.video) return notify("warning", videoModelHint);
  await ctx.run(async job => {
    const replaced = episodes.filter(entry => entry.clips.length && (entry.runStep !== "prompt" || needsRerun(entry))).length;
    const action = item ? needsRerun(item) ? "重新运行剧集" : "运行剧集" : "批量运行";
    const target = item ? item.name : "全部可运行剧集，共 " + episodes.length + " 集" +
      (episodes.length < ctx.episodes.length ? " · 跳过 " + (ctx.episodes.length - episodes.length) + " 集" : "");
    const warning = replaced ? (item ? "本集" : "其中 " + replaced + " 集") + "已有的分镜、提示词和视频关联会被替换，素材文件会保留。" : "";
    if (!await job.confirmText(action, target, "提取资产、拆分剧本和生成提示词可能多次调用文本模型。" + warning)) return;
    await runEpisodes(job, episodes, (episode, message) => {
      if (message) progress.set(episode, message);
      else progress.delete(episode);
    });
    notify("success", "运行完成");
  }, { kind: "run", episodes, batch: !item });
}

async function parseRule(script: string, signal: AbortSignal) {
  let result: string | undefined;
  await ctx.run(async job => {
    // 解析独立于本集生成队列，关闭导入窗口只中止这次调用。
    job.signal = signal;
    try {
      if (!await job.confirmText("AI 解析正则", "剧本开头 " + script.length + " 字", "识别成功后会替换当前拆分规则。")) return;
      result = await job.generate("episodeRegex", script);
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }, "independent");
  return result;
}

async function importEpisodes(items: { name: string; content: string }[]) {
  const added = await docs.append(items);
  ctx.episodes.push(...added);
  if (added[0]) locateEpisode(added[0].id);
}

async function removeEpisode(item: Episode) {
  if (episodeBusy(ctx, item)) return;
  if (item.clips.some(clip => clip.media?.pending)) {
    notify("warning", "本集还有未确认结果的视频任务，请先恢复查询");
    return;
  }
  await ctx.run(async () => {
    const index = ctx.episodes.indexOf(item);
    if (index < 0) return;
    if (item.clips.some(clip => ctx.unsavedPrompts.has(clip))) throw new Error("本集有尚未保存的提示词，请先保存再移除剧集");
    await docs.detach(item.id);
    ctx.episodes.splice(index, 1);
    if (selected.value === item.id) {
      selected.value = ctx.episodes[index]?.id ?? ctx.episodes[index - 1]?.id;
      void reveal(episode.value);
    }
    notify("success", "已从项目移除剧集，原文件已保留");
  });
}
</script>

<style scoped lang="scss">
.dramaWorkspace {
  container-type: inline-size;
  --panelLine: var(--el-border-color-lighter);
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  font-size: 14px;
  background: var(--el-bg-color);
  color: var(--el-text-color-primary);
  h2, p { margin: 0; }
  h2 { font-size: 16px; font-weight: 600; }
  :deep(.sectionIcon) {
    flex: none; width: 32px; height: 32px; padding: 6px;
    border-radius: var(--ui-radius);
    color: var(--el-color-primary); background: var(--el-color-primary-light-9);
  }
  .el-button + .el-button { margin-inline-start: 0; }
  button:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
  .toolbar {
    display: flex;
    align-items: center;
    padding: 10px 12px;
    padding-inline-start: var(--panelBackInset, 12px);
    gap: 12px;
    border-bottom: 1px solid var(--panelLine);
    > .el-button { height: 34px; padding-inline: 14px; }
    .modelToggle { display: none; }
    .divider { width: 1px; height: 18px; background: var(--el-border-color-light); margin: 0 6px; }
    .el-button svg { font-size: 16px; margin-inline-end: 6px; }
    .toolGroup {
      display: flex;
      align-items: center;
      gap: 2px;
      margin-inline-start: auto;
      .el-button {
        padding-inline: 8px; height: 34px;
        font-size: 13px; font-weight: 500;
        --el-button-text-color: var(--el-text-color-regular);
        &:enabled:hover { color: var(--el-text-color-primary); }
        &[aria-pressed="true"] { background: var(--el-color-primary-light-9); color: var(--el-color-primary-dark-2); }
      }
    }
    @container (max-width: max(1400px, 82rem)) {
      .toolGroup {
        .poolSuffix { display: none; }
        .el-button { padding-inline: 6px; }
      }
    }
    @container (max-width: max(1150px, 66rem)) {
      flex-wrap: wrap;
      gap: 8px;
      .toolGroup { order: 1; .poolSuffix { display: inline; } }
      :deep(.modelStrip) { order: 2; flex-basis: 100%; max-width: none; }
    }
    @container (max-width: max(650px, 38rem)) {
      padding-block: 8px;
      padding-inline-end: 10px;
      gap: 6px;
      > .el-button { padding-inline: 9px; }
      .modelToggle {
        display: inline-flex;
        &[aria-expanded="true"] { border-color: var(--el-color-primary-light-5); color: var(--el-color-primary); }
      }
      :deep(.modelStrip.collapsed) { display: none; }
      .toolGroup {
        gap: 0;
        .poolSuffix { display: none; }
        .el-button { padding-inline: 5px; }
        .divider { margin-inline: 3px; }
      }
    }
    @container (max-width: max(520px, 31rem)) {
      .toolGroup {
        .resourceName { display: none; }
        .el-button { width: 36px; svg { margin: 0; font-size: 18px; } }
      }
    }
    @container (max-width: 380px) {
      .modelToggle svg { display: none; }
      .toolGroup .el-button { width: 32px; }
    }
  }
  .notice {
    display: flex; align-items: center; gap: 8px;
    background: var(--el-fill-color-lighter); border-bottom: 1px solid var(--panelLine);
    padding: 4px 12px 4px 16px; color: var(--el-text-color-regular); font-size: 13px;
    span { flex: 1; min-width: 0; line-height: 1.5; overflow-wrap: anywhere; max-height: calc(var(--appContentHeight, 100dvh) * 0.12); overflow: auto; }
  }
  .mainArea {
    display: flex;
    min-height: 0;
    flex: 1;
    .episodeMenu {
      flex: 0 0 clamp(204px, 16%, 256px);
      min-width: 0;
      padding: 16px 12px;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      border-inline-end: 1px solid var(--panelLine);
      .batch {
        padding-bottom: 12px;
        .el-button {
          --el-button-disabled-text-color: var(--el-text-color-secondary);
          width: 100%;
          svg { margin-inline-end: 8px; font-size: 16px; }
        }
      }
      h2 {
        display: flex; align-items: center; gap: 6px;
        padding: 8px 10px;
        font-size: 13px;
        font-weight: 500;
        color: var(--el-text-color-secondary);
        span { margin-inline-start: auto; font-variant-numeric: tabular-nums; }
        svg { font-size: 16px; }
      }
      .episodeJump { width: 100%; margin-block: 2px 8px; flex: none; }
      .episodePages {
        justify-content: center; flex: none; margin-top: 8px;
        span { font-size: 12px; white-space: nowrap; margin-inline: 6px; color: var(--el-text-color-secondary); }
      }
      .episodeList {
        overflow: auto; scrollbar-width: thin; flex: 1;
        .episodeEmpty {
          display: flex; flex-direction: column; align-items: center; gap: 6px;
          padding: 24px 6px; color: var(--el-text-color-secondary); font-size: 13px;
          svg { font-size: 28px; }
        }
        .episodeItem {
          display: flex; align-items: center;
          color: var(--el-text-color-regular);
          margin-bottom: 4px;
          padding-inline: 4px 6px;
          border-radius: var(--ui-radius);
          .selectEpisode {
            display: flex; align-items: center;
            flex: 1; min-width: 0; border: 0; background: none; color: inherit;
            font: inherit; line-height: 1.5; padding: 10px 6px; cursor: pointer; border-radius: inherit;
            .title {
              text-align: start; display: -webkit-box; overflow: hidden; overflow-wrap: anywhere; text-wrap: balance;
              -webkit-line-clamp: 2; -webkit-box-orient: vertical;
            }
          }
          .episodeAction {
            flex: none; padding: 0; width: 28px; height: 28px; font-size: 16px;
            --el-button-text-color: var(--el-text-color-secondary);
            --el-button-disabled-text-color: var(--el-disabled-text-color);
            @media (any-pointer: coarse) { width: 32px; height: 32px; }
            &:enabled:hover, &.is-loading { color: var(--el-color-primary); }
            &.is-loading {
              opacity: 1;
              &::before { display: none; }
            }
            &.remove:enabled:hover { color: var(--el-color-danger); }
          }
          .statusError { color: var(--el-color-danger); font-weight: bold; }
          &:hover { background: var(--el-fill-color); }
          &.current {
            background: var(--el-color-primary-light-9); color: var(--el-color-primary-dark-2); font-weight: 500;
            .episodeAction { --el-button-text-color: var(--el-text-color-regular); }
          }
        }
      }
    }
    .empty {
      flex: 1;
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      gap: 10px; padding: 24px; text-align: center;
      color: var(--el-text-color-secondary);
      svg { font-size: 40px; }
      h2 { color: var(--el-text-color-regular); font-size: 15px; }
      p { font-size: 13px; }
    }
    .workArea {
      min-width: 0;
      flex: 1;
      overflow: auto;
      padding: 0 clamp(16px, 1.6vw, 32px) 16px;
      .overview {
        padding-block: 16px 20px;
        border-bottom: 1px solid var(--panelLine);
        h2 {
          display: flex; align-items: center; gap: 10px;
          overflow-wrap: anywhere; margin-bottom: 12px; line-height: 1.5;
        }
        .summary {
          --overviewHeight: clamp(264px, calc(var(--appContentHeight, 100dvh) * 0.35), 350px);
          display: grid;
          grid-template-columns: minmax(260px, 1fr) minmax(320px, 1.6fr);
          grid-template-rows: minmax(144px, auto);
          gap: 16px;
          .scriptContent {
            display: flex;
            align-items: flex-start;
            text-align: start;
            font: inherit;
            color: var(--el-text-color-regular);
            background: var(--el-fill-color-lighter);
            border: 1px solid var(--panelLine);
            border-radius: var(--ui-radius-large);
            padding: 14px;
            overflow: auto; max-height: var(--overviewHeight); scrollbar-width: thin;
            cursor: pointer;
            span { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.7; }
            &:disabled { cursor: default; }
            &:not(:disabled):hover { background: var(--el-fill-color-light); border-color: var(--el-border-color); }
          }
          .assetsBlock { min-width: 0; overflow: auto; }
          @container (max-width: 850px) {
            --overviewHeight: 350px;
            grid-template-columns: minmax(0, 1fr);
            grid-template-rows: auto auto;
            gap: 12px;
            .scriptContent { min-height: 76px; max-height: 180px; }
          }
        }
        .error { color: var(--el-color-danger); margin-top: 8px; overflow-wrap: anywhere; line-height: 1.5; }
      }
    }
    @container (max-width: 760px) {
      flex-direction: column;
      .episodeMenu {
        flex: 0 0 auto; padding: 0 6px; border-inline-end: 0; border-bottom: 1px solid var(--panelLine);
        flex-direction: row; align-items: center;
        .batch { padding: 6px; border-bottom: 0; .el-button { padding: 6px; font-size: 13px; } }
        h2 { display: none; }
        &.searchable {
          flex-wrap: wrap;
          .episodeJump { flex: 1; min-width: 96px; margin: 0 4px; }
          .episodePages { margin: 0; }
          .episodeList { flex: 1 0 100%; order: 1; }
        }
        .episodeList {
          display: flex; padding: 4px; scrollbar-width: thin; scroll-padding-inline: 4px;
          .episodeEmpty { justify-content: center; padding: 0 6px; svg, small { display: none; } }
          .episodeItem {
            flex: 0 0 min(180px, 100%); margin: 0 4px 0 0;
            .selectEpisode .title { display: block; text-overflow: ellipsis; white-space: nowrap; text-wrap: nowrap; }
            .episodeAction { width: 30px; height: 32px; }
          }
        }
      }
      .workArea { padding: 0 12px; .overview { padding-block: 12px 16px; } }
    }
  }
}
</style>

<style lang="scss">
.dramaEditorDialog.el-dialog {
  --dialogInset: clamp(14px, 2vw, 24px);
  padding: 0;
  display: flex;
  flex-direction: column;
  max-width: calc(100% - 24px);
  max-height: calc(var(--appContentHeight, 100dvh) - 24px);
  overflow: hidden;
  > .el-dialog__header {
    position: relative;
    padding: 16px var(--dialogInset);
    border-bottom: 1px solid var(--el-border-color-lighter);
    .el-dialog__title {
      display: block; font-size: 18px; font-weight: 600; line-height: 1.5;
      padding-inline-end: 32px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .el-dialog__headerbtn {
      top: 50%; transform: translateY(-50%); right: auto; inset-inline-end: calc(var(--dialogInset) - 6px);
      display: grid; place-items: center; width: 32px; height: 32px; border-radius: var(--ui-radius);
      &:hover { background: var(--el-fill-color-light); }
      &:focus-visible { outline: 2px solid var(--el-color-primary); }
    }
  }
  > .el-dialog__body {
    min-height: 0;
    overflow: auto;
    padding: 16px var(--dialogInset);
    font-size: 14px;
  }
  > .el-dialog__footer {
    padding: 14px var(--dialogInset);
    border-top: 1px solid var(--el-border-color-lighter);
    > .el-button + .el-button { margin-inline-start: 8px; }
  }
}
</style>
