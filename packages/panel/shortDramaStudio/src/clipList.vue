<template>
  <section ref="container" class="clipList" aria-label="剧集片段">
    <header ref="toolbar" class="clipToolbar" :class="{ pinned: episode.clips.length > 1 }">
      <h2>
        <studioIcon class="sectionIcon" name="film" />
        剧集片段
        <el-select-v2 v-if="episode.clips.length > 4" class="clipJump" :options="clipOptions" size="small"
          aria-label="按编号或原文定位片段" title="按编号或原文定位片段" :placeholder="episode.clips.length + ' 个片段'" filterable defaultFirstOption
          :fitInputWidth="260" noMatchText="未找到片段" @change="locateClip" />
        <span v-else class="clipCount">{{ episode.clips.length }} 个片段</span>
        <el-dropdown trigger="click" :disabled="episodeLocked">
          <el-button class="moreButton" text aria-label="更多片段操作" title="更多片段操作" :disabled="episodeLocked"><studioIcon name="more" /></el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item @click="edit(newClip('', 5), 'script')">添加分镜</el-dropdown-item>
              <el-dropdown-item :disabled="episodeBusy(ctx, episode)" @click="split">{{ episode.clips.length ? "重新拆分" : "拆分剧本" }}</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </h2>
      <div class="batchActions">
        <template v-for="action in batchActions" :key="action.kind">
          <el-dropdown v-if="action.partial" trigger="click" :disabled="!action.clips.length">
            <el-button class="batchOptions" :type="action.type" :disabled="!action.clips.length">
              <studioIcon :name="action.icon" />{{ action.label }}
            </el-button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item :disabled="!action.missing.length" @click="runBatch(action.kind, true)">
                  {{ action.missing.length ? '仅补齐缺失的 ' + action.missing.length + ' 个片段' : '暂无可补齐的片段' }}
                </el-dropdown-item>
                <el-dropdown-item @click="runBatch(action.kind)">生成全部可用片段（{{ action.clips.length }}）</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
          <el-button v-else :type="action.type" :disabled="!action.clips.length" @click="runBatch(action.kind, action.empty)">
            <studioIcon :name="action.icon" />{{ action.label }}
          </el-button>
        </template>
        <el-button :disabled="!downloadCount" @click="download">
          <studioIcon name="download" />下载本集视频（{{ downloadCount }}/{{ episode.clips.length }}）
        </el-button>
        <button v-if="missingClips.length" class="locateButton" type="button" title="定位下一个未完成的片段"
          @click="locateNext(missingClips)">缺 {{ missingClips.length }} 个视频</button>
      </div>
      <div v-if="batchResults.length" class="batchResults" role="status">
        <span v-for="result in batchResults" :key="result.kind">
          上次批量生成{{ result.kind === "prompt" ? "提示词" : "视频" }} · 成功 {{ result.success }} 个
          <button v-if="result.failed.length" class="locateButton failed" type="button" title="定位下一个失败的片段"
            @click="locateNext(result.failed)">失败 {{ result.failed.length }} 个</button>
          <button v-if="result.pending.length" class="locateButton" type="button" title="定位下一个待查询的片段"
            @click="locateNext(result.pending)">待查询 {{ result.pending.length }} 个</button>
          <span v-if="result.cancelled">已取消 {{ result.cancelled }} 个</span>
        </span>
      </div>
    </header>
    <article v-for="(clip, index) in episode.clips" :key="clip.id" class="clipRow" tabindex="-1" :aria-label="'片段 ' + (index + 1)">
      <h3><span>{{ String(index + 1).padStart(2, "0") }}</span></h3>
      <div class="clipBody">
        <section class="clipBlock">
          <header>
            <span class="clipLabel"><studioIcon name="script" />剧集片段</span>
            <div class="clipActions">
              <el-button size="small" :disabled="clipBusy(ctx, clip, 'edit')" @click="edit(clip, 'script')">编辑</el-button>
            </div>
          </header>
          <div class="blockMedia">
            <p tabindex="0">{{ clip.content }}</p>
          </div>
        </section>
        <section class="clipBlock">
          <header>
            <span class="clipLabel"><studioIcon name="magic" />提示词</span>
            <div class="clipActions">
              <el-button size="small" @click="edit(clip, 'prompt')">展开</el-button>
              <el-button size="small" type="primary" plain :loading="ctx.jobs.prompt.has(clip)" :disabled="clipBusy(ctx, clip, 'prompt')" @click="generate(clip)">
                {{ promptStatus(clip) || (clip.prompt ? "重新生成" : "生成") }}
              </el-button>
              <el-button v-if="clip.prompt" size="small" aria-label="AI 优化提示词" :disabled="clipBusy(ctx, clip, 'prompt')" @click="edit(clip, 'refine')">AI 优化<span class="actionSuffix">提示词</span></el-button>
            </div>
          </header>
          <div class="blockMedia">
            <span v-if="ctx.unsavedPrompts.has(clip)" class="clipError" role="alert">提示词未保存，请展开核对后保存</span>
            <span v-else-if="ctx.jobs.prompt.has(clip)" role="status">提示词{{ promptStatus(clip) }}…</span>
            <span v-else-if="clip.error" class="clipError" role="alert">生成失败：{{ clip.error }}</span>
            <clipPrompt v-if="clip.prompt || !ctx.jobs.prompt.has(clip)" :ctx="ctx" :prompt="ctx.unsavedPrompts.get(clip)?.prompt ?? clip.prompt" inline
              :disabled="clipBusy(ctx, clip, 'prompt')" @save="savePrompt(clip, $event)" />
          </div>
        </section>
        <clipVideo :ctx="ctx" :episode="episode" :clip="clip" :active="active"
          @duration="edit(clip, 'duration')" />
      </div>
    </article>
    <div v-if="episode.clips.length" class="reachBottom">— 到底了 —</div>
    <el-empty v-else description="暂无片段" :imageSize="70" />
    <clipEditor v-if="editing" :ctx="ctx" :episode="episode" :clip="editing.clip" :mode="editing.mode" :active="active"
      @closed="editing = undefined" />
  </section>
</template>

<script setup lang="ts">
import { computed, ref, shallowReactive, shallowRef } from "vue";
import { ElButton, ElDropdown, ElDropdownItem, ElDropdownMenu, ElEmpty, ElSelectV2 } from "element-plus";
import { providePromptReferences } from "./usePromptReferences";
import { notify } from "./notify";
import { StudioConflict } from "./documents";
import clipEditor from "./clipEditor.vue";
import clipPrompt from "./clipPrompt.vue";
import clipVideo from "./clipVideo.vue";
import studioIcon from "./studioIcon.vue";
import { confirmVideos, downloadEpisode } from "./video";
import { clipBusy, episodeBusy, errorText } from "./studioSession";
import { newClip, saveClip, splitEpisode, writePrompt } from "./storyboard";
import { textModelHint, videoModelHint, type Clip, type Episode, type StudioContext } from "./studioTypes";

const props = defineProps<{ ctx: StudioContext; episode: Episode; active: boolean }>();
const { ctx, episode } = props;
providePromptReferences(ctx, episode);
const container = ref<HTMLElement>();
const toolbar = ref<HTMLElement>();
const clipOptions = computed(() => episode.clips.map((clip, index) => ({
  value: index,
  label: String(index + 1).padStart(2, "0") + " · " + clip.content.trim().replace(/\s+/g, " "),
})));

function locateClip(index: number) {
  const row = container.value?.querySelectorAll<HTMLElement>(".clipRow")[index];
  if (!row) return;
  const bar = toolbar.value;
  // 窄屏和批量结果可能让工具栏折行，定位时给吸顶区域留出实际高度。
  const offset = bar && getComputedStyle(bar).position === "sticky" ? bar.offsetHeight : 0;
  row.style.scrollMarginTop = offset + 8 + "px";
  row.scrollIntoView({ block: "start" });
  row.focus({ preventScroll: true });
}

const cursors = new WeakMap<Clip[], number>();
function locateNext(clips: Clip[]) {
  const cursor = cursors.get(clips) ?? 0;
  const clip = clips[cursor];
  if (!clip) return;
  locateClip(episode.clips.indexOf(clip));
  cursors.set(clips, (cursor + 1) % clips.length);
}

function promptStatus(clip: Clip) {
  const job = ctx.jobs.prompt.get(clip);
  return job?.queued?.has(clip) ? "排队中" : job ? "生成中" : "";
}

const episodeLocked = computed(() => ctx.busy || ctx.signal.aborted || ctx.running.has(episode));
function batchRunning(kind: "video" | "prompt") {
  return [...ctx.jobs[kind].values()].some(job => job.batch === episode);
}
const batchActions = computed(() => ([
  { kind: "prompt", label: "生成本集提示词", icon: "magic", type: "default" },
  { kind: "video", label: "生成本集视频", icon: "video", type: "primary" },
] as const).map(action => {
  const { kind } = action;
  const needsResult = (clip: Clip) => kind === "prompt" ? !clip.prompt.trim() : !clip.media?.path;
  const clips = batchRunning(kind) ? [] : episode.clips.filter(clip => !clipBusy(ctx, clip, kind)
    && (kind === "prompt" || clip.media?.pending || clip.prompt.trim()));
  const empty = episode.clips.every(needsResult);
  return { ...action, clips, missing: clips.filter(needsResult), empty, partial: !empty && episode.clips.some(needsResult) };
}));
const missingClips = computed(() => episode.clips.filter(clip => !clip.media?.path));
const downloadCount = computed(() => episode.clips.length - missingClips.value.length);
const batchResults = computed(() => {
  const current = new Set(episode.clips);
  return (["prompt", "video"] as const).flatMap(kind => {
    const result = ctx.batchResults[kind].get(episode);
    return result?.clips.every(clip => current.has(clip)) ? [{ kind, ...result }] : [];
  });
});
type EditMode = "script" | "prompt" | "refine" | "duration";
const editing = shallowRef<{ clip: Clip; mode: EditMode }>();
let saving: Promise<void> | undefined;

async function edit(clip: Clip, mode: EditMode) {
  await saving;
  if (mode !== "script" && !episode.clips.includes(clip)) return;
  if (mode !== "prompt" && (episodeLocked.value || clipBusy(ctx, clip, mode === "refine" ? "prompt" : "edit"))) return;
  editing.value = { clip, mode };
}

function savePrompt(clip: Clip, prompt: string) {
  saving = ctx.run(async job => {
    try {
      await saveClip(job, episode, clip, { prompt });
      ctx.unsavedPrompts.delete(clip);
    } catch (error) {
      // 只在当前项目会话保留失败稿，切集后仍可展开处理文件冲突。
      ctx.unsavedPrompts.set(clip, { prompt, conflict: error instanceof StudioConflict });
      throw error;
    }
    notify("success", "更新成功");
  }, "quiet");
}

async function split() {
  if (!ctx.models.prompt) return notify("warning", textModelHint);
  if (episode.clips.some(clip => clip.media?.pending)) return notify("warning", "本集有视频任务，请先恢复查询");
  await ctx.run(async job => {
    const warning = episode.clips.length ? "成功后会替换本集分镜、提示词和视频关联。已有素材文件会保留。" : undefined;
    if (!await job.confirmText(episode.clips.length ? "重新拆分剧本" : "拆分剧本", episode.name, warning)) return;
    await splitEpisode(job, episode);
  }, { kind: "split", episodes: [episode] });
}

function generate(clip: Clip) {
  if (!ctx.models.prompt) return notify("warning", textModelHint);
  return ctx.run(async job => {
    const target = episode.name + " · 片段 " + String(episode.clips.indexOf(clip) + 1).padStart(2, "0");
    if (!await job.confirmText("生成提示词", target, clip.prompt ? "生成成功后会替换当前提示词。" : undefined)) return;
    await writePrompt(job, episode, clip);
  }, { clips: [clip], kind: "prompt" });
}

async function runBatch(kind: "prompt" | "video", missingOnly = false) {
  // 先等行内提示词失焦保存，再决定哪些片段需要补齐，避免覆盖刚输入的内容。
  await saving;
  const action = batchActions.value.find(item => item.kind === kind)!;
  const clips = missingOnly ? action.missing : action.clips;
  if (!clips.length) return;
  if (kind === "prompt" && !ctx.models.prompt) return notify("warning", textModelHint);
  if (kind === "video" && !ctx.models.video && clips.some(clip => !clip.media?.pending)) return notify("warning", videoModelHint);
  const queued = shallowReactive(new Set(clips));
  return ctx.run(async job => {
    if (kind === "prompt" && !await job.confirmText(missingOnly ? "补齐本集提示词" : "生成本集提示词", episode.name + " · " + clips.length + " 个片段",
      clips.some(clip => clip.prompt) ? "其中 " + clips.filter(clip => clip.prompt).length + " 个片段已有提示词，生成成功后会替换。" : undefined)) return;
    const generate = kind === "video" ? await confirmVideos(job, episode, clips) : (clip: Clip) => writePrompt(job, episode, clip);
    if (!generate) return;
    ctx.batchResults[kind].delete(episode);
    const errors: string[] = [];
    const failed = new Set<Clip>();
    const pending = new Set<Clip>();
    let success = 0;
    let cancelled = 0;
    let next = 0;
    const worker = async () => {
      while (!job.signal.aborted && next < clips.length) {
        const index = next++;
        const clip = clips[index]!;
        queued.delete(clip);
        try {
          if (await generate(clip) === false) cancelled++;
          else success++;
        } catch (cause) {
          if (!job.signal.aborted) {
            if (kind === "video" && clip.media?.pending) pending.add(clip);
            else failed.add(clip);
            errors.push("片段 " + (episode.clips.indexOf(clip) + 1) + "：" + errorText(cause));
          }
        } finally {
          ctx.jobs[kind].delete(clip);
        }
      }
    };
    // ACT: 本地项目没有远端任务队列，每次最多并行处理三个片段，避免整集同时提交。
    await Promise.all(Array.from({ length: Math.min(clips.length, 3) }, worker));
    if (job.signal.aborted) return;
    // 并发结束顺序不固定，按剧集中的片段顺序逐个定位。
    ctx.batchResults[kind].set(episode, {
      clips, success, cancelled, failed: clips.filter(clip => failed.has(clip)), pending: clips.filter(clip => pending.has(clip)),
    });
    if (errors.length) throw new Error(errors.join("，"));
  }, { clips, kind, batch: episode, queued });
}

function download() {
  return ctx.run(async job => {
    if (await downloadEpisode(job, episode)) notify("success", "下载完成");
  }, "independent");
}
</script>

<style scoped lang="scss">
.clipList {
  container-type: inline-size;
  padding-block: 6px 16px;
  .clipToolbar {
    display: flex; align-items: center; flex-wrap: wrap; gap: 10px;
    padding-block: 10px;
    @media (min-height: 620px) {
      &.pinned {
        position: sticky; top: 0; z-index: 3;
        background: var(--el-bg-color);
        box-shadow: 0 1px var(--panelLine);
      }
    }
    h2 {
      display: flex; align-items: center; flex-wrap: wrap; gap: 10px;
      margin: 0; font-size: 16px; line-height: 1.5; font-weight: 600;
      .clipCount {
        font-size: 13px; font-weight: 400; color: var(--el-text-color-secondary);
        font-variant-numeric: tabular-nums; white-space: nowrap;
      }
      .clipJump { width: 116px; font-weight: 400; }
      .moreButton {
        width: 32px; height: 32px; padding: 0; color: var(--el-text-color-regular);
        svg { font-size: 18px; }
        &:enabled:hover { color: var(--el-text-color-primary); }
      }
    }
    .batchActions {
      display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-inline-start: auto;
      .el-button {
        margin: 0; padding-inline: 12px; border-radius: var(--ui-radius);
        font-variant-numeric: tabular-nums;
        svg { font-size: 16px; margin-inline-end: 6px; }
      }
      .batchOptions::after {
        content: ""; width: 6px; height: 6px; margin: -3px 0 0 8px;
        border: solid currentColor; border-width: 0 1.5px 1.5px 0; transform: rotate(45deg);
      }
    }
    .batchResults {
      display: flex; width: 100%; justify-content: flex-end; flex-wrap: wrap; gap: 4px 16px;
      font-size: 13px; color: var(--el-text-color-regular); font-variant-numeric: tabular-nums;
      > span { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; }
    }
    .locateButton {
      padding: 2px; min-height: 26px; border: none; border-radius: var(--ui-radius-small);
      font: inherit; font-size: 13px; color: var(--el-color-primary); background: transparent;
      cursor: pointer; white-space: nowrap; text-decoration: underline; text-underline-offset: 3px;
      &.failed { color: var(--el-color-danger); }
      &:hover { background: var(--el-fill-color-light); }
      &:focus-visible { outline: 2px solid currentColor; }
      @media (any-pointer: coarse) { min-height: 32px; }
    }
  }
  .clipRow {
    // 提示词编辑器内部有独立层级，滚动时须整体位于吸顶工具栏下方。
    isolation: isolate;
    margin-top: 8px;
    scroll-margin-top: 68px;
    outline: none;
    &:focus h3 span { color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
    &:focus-visible h3 span { outline: 2px solid var(--el-color-primary); }
    & + .clipRow { margin-top: 20px; }
    h3 {
      display: flex; align-items: center; gap: 10px; margin: 0 0 6px;
      font-size: 13px; line-height: 1.5; font-weight: 600; font-variant-numeric: tabular-nums;
      span {
        min-width: 32px; padding: 2px 7px; text-align: center;
        border-radius: var(--ui-radius-small); color: var(--el-text-color-primary); background: var(--el-fill-color);
      }
      &::after { content: ""; flex: 1; height: 1px; background: var(--panelLine); }
    }
    .clipBody {
      display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px;
      :deep(.clipBlock) {
        display: flex; flex-direction: column; min-width: 0;
        header {
          flex: 1; display: flex; align-items: center; align-content: center; justify-content: space-between; flex-wrap: wrap;
          min-height: 28px; margin-bottom: 8px; gap: 6px;
          .clipLabel {
            display: inline-flex; align-items: center; gap: 6px; white-space: nowrap;
            font-size: 13px; line-height: 1.5; font-weight: 500; color: var(--el-text-color-primary);
            > svg { font-size: 16px; color: var(--el-text-color-secondary); }
          }
          .clipActions {
            display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-inline-start: auto;
            .el-button {
              margin: 0; padding-inline: 8px; border-radius: var(--ui-radius);
              &:not(.el-button--primary) { --el-button-border-color: var(--el-border-color-light); }
              @media (any-pointer: coarse) { height: 32px; }
            }
          }
        }
        .blockMedia {
          display: flex; flex-direction: column; align-items: center; justify-content: center;
          flex: none; width: 100%; height: 250px; overflow: hidden;
          border: 1px solid var(--panelLine); border-radius: var(--ui-radius-large);
          background: var(--el-fill-color-lighter); color: var(--el-text-color-secondary); font-size: 13px;
          &:hover { border-color: var(--el-border-color); }
          > [role="status"] { flex: none; padding: 6px 8px; color: var(--el-text-color-regular); }
          > p {
            width: 100%; height: 100%; box-sizing: border-box;
            margin: 0; padding: 14px; overflow: auto; scrollbar-width: thin;
            white-space: pre-wrap; overflow-wrap: anywhere;
            font-size: 14px; line-height: 1.7; color: var(--el-text-color-regular);
            &:focus-visible { outline: none; }
          }
          .clipError { max-height: 40%; padding: 8px; color: var(--el-color-danger); overflow: auto; overflow-wrap: anywhere; }
        }
      }
      // 只给本组件的剧本和提示词标出焦点，成片预览由播放按钮提示。
      .clipBlock .blockMedia:focus-within { border-color: var(--el-color-primary); }
    }
  }
  .reachBottom { margin-top: 20px; padding: 12px 0; text-align: center; color: var(--el-text-color-secondary); font-size: 13px; }
  @container (max-width: 680px) {
    .clipRow .clipBody {
      grid-template-columns: minmax(0, 1fr);
      gap: 16px;
      > .clipBlock:first-child .blockMedia { height: auto; max-height: 200px; min-height: 68px; }
      :deep(.clipBlock:last-child .blockMedia) { height: clamp(164px, 56cqw, 280px); }
    }
  }
  @container (680px < width < 1060px) or (max-width: 360px) {
    .clipRow .clipBody :deep(.clipBlock) {
      header {
        gap: 4px;
        .clipLabel > svg { display: none; }
        .clipActions {
          gap: 4px;
          .el-button { padding-inline: 6px; }
          .actionSuffix { display: none; }
        }
      }
    }
  }
  @container (680px < width < 920px) {
    .clipRow .clipBody {
      gap: 10px;
      :deep(.clipBlock header) {
        flex-direction: column; align-items: flex-start; justify-content: flex-start; align-content: flex-start;
        .clipLabel { min-height: 24px; }
        @media (any-pointer: coarse) { .clipLabel { min-height: 32px; } }
        .clipActions { margin-inline-start: 0; }
      }
    }
  }
  @container (max-width: max(770px, 43rem)) {
    .clipRow { scroll-margin-top: 112px; }
    .clipToolbar .batchActions {
      width: 100%;
      .el-button, .el-dropdown { flex: 1 1 auto; }
      .batchOptions { width: 100%; }
    }
  }
  @container (max-width: max(460px, 28rem)) {
    .clipToolbar.pinned { position: static; box-shadow: none; }
    .clipRow { scroll-margin-top: 8px; }
    .clipToolbar .batchActions {
      gap: 4px;
      .el-button {
        padding-inline: 4px; font-size: 12px;
        svg { display: none; }
      }
    }
  }
}
</style>
