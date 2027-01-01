<template>
  <el-dialog class="dramaEditorDialog" v-model="visible" :title="title" :width="width" appendToBody alignCenter destroyOnClose
    :showClose="mode !== 'prompt' && !saving" :closeOnPressEscape="!saving" :closeOnClickModal="false"
    :beforeClose="close" @opened="scrollHistory" @closed="emit('closed')">
    <template v-if="mode === 'script' || mode === 'duration'">
      <scriptEditor v-if="mode === 'script'" v-model="content" label="剧集片段" :disabled="busy" />
      <div v-if="editDuration" class="durationField" :class="{ creating }">
        <span v-if="creating">片段时长</span>
        <span v-if="!durationOptions" role="status">正在读取可用时长…</span>
        <el-input-number v-else-if="!durationOptions.length" v-model="duration" :min="1" :disabled="busy"
          aria-label="片段时长" @keydown.enter="mode === 'duration' && save()">
          <template #suffix>秒</template>
        </el-input-number>
        <el-radio-group v-else-if="durationOptions.length <= 3" v-model="duration" :disabled="busy" aria-label="片段时长">
          <el-radio-button v-for="seconds in durationOptions" :key="seconds" :value="seconds">{{ seconds }} 秒</el-radio-button>
        </el-radio-group>
        <el-select v-else :modelValue="unsupportedDuration ? undefined : duration" :disabled="busy" aria-label="片段时长"
          placeholder="请选择时长" @change="duration = $event">
          <el-option v-for="seconds in durationOptions" :key="seconds" :value="seconds" :label="seconds + ' 秒'" />
        </el-select>
        <div v-if="durationError" class="durationWarning" role="alert">
          {{ durationError }}。可先手动填写时长，生成前会重新核对。
          <el-button link type="primary" @click="durationRetry++">重试</el-button>
        </div>
        <span v-else-if="unsupportedDuration" class="durationWarning" role="status">
          {{ creating ? "请为新片段选择时长" : "当前视频配置不支持 " + duration + " 秒，请重新选择时长" }}
        </span>
      </div>
    </template>
    <el-splitter v-else-if="mode === 'prompt'" class="promptEditLayout" :layout="narrow ? 'vertical' : 'horizontal'">
      <el-splitter-panel size="24%" min="15%">
        <section>
          <h3>剧集片段</h3>
          <scriptEditor v-model="content" label="剧集片段" :disabled="busy" />
        </section>
      </el-splitter-panel>
      <el-splitter-panel min="30%">
        <section>
          <h3>提示词
            <el-select v-if="clip.promptHistory.length" :modelValue="version" size="small" aria-label="提示词历史" :disabled="saving" @change="changeVersion">
              <el-option v-for="(_, index) in versions" :key="index" :label="versionLabel(index)" :value="index" />
            </el-select>
          </h3>
          <div v-if="ctx.jobs.prompt.has(clip) && !versions[version]" class="promptEmpty" role="status">
            {{ ctx.jobs.prompt.get(clip)?.queued?.has(clip) ? "提示词排队中…" : "提示词生成中…" }}
          </div>
          <clipPrompt v-else :key="version" ref="editor" :disabled="busy" :ctx="ctx" :prompt="versions[version]" :initialDraft="drafts.get(version)" />
        </section>
      </el-splitter-panel>
      <el-splitter-panel size="26%" min="15%">
        <section>
          <h3>输出视频</h3>
          <clipMedia v-if="clip.media?.path" :ctx="ctx" :path="clip.media.path" label="输出视频" :active="active && visible" preview />
          <div v-else class="promptEmpty">暂无视频</div>
        </section>
      </el-splitter-panel>
    </el-splitter>
    <div v-else class="refineBody">
      <div class="references">
        <el-popover v-for="item in references" :key="item.label" :trigger="['hover', 'click', 'focus']" placement="bottom-start"
          width="min(420px, 86vw)">
          <template #reference><el-button size="small" type="primary" plain>{{ item.label }}</el-button></template>
          <div class="refText">{{ item.text }}</div>
        </el-popover>
      </div>
      <div ref="messages" class="messages" role="log" aria-label="优化记录" tabindex="0">
        <template v-for="entry in refinements" :key="entry.createdAt">
          <div class="userRow">
            <small>我 · {{ new Date(entry.createdAt).toLocaleString() }}</small>
            <p>{{ entry.instruction }}</p>
          </div>
          <div class="replyRow">
            <small>AI 助手 · {{ new Date(entry.createdAt).toLocaleString() }}</small>
            <p v-if="entry.error" role="alert">{{ entry.error }}</p>
            <template v-else-if="entry.result">
              <p>{{ promptPreview(ctx, episode, entry.result) }}</p>
              <el-button size="small" type="primary" :disabled="busy" @click="apply(entry.result)">应用到分镜</el-button>
            </template>
          </div>
        </template>
        <template v-if="sending">
          <div class="userRow"><small>我</small><p>{{ sending }}</p></div>
          <div class="replyRow"><small>AI 助手</small><p>正在优化提示词…</p></div>
        </template>
      </div>
      <div class="sender">
        <el-input v-model="request" type="textarea" resize="none" :autosize="{ minRows: 2, maxRows: 6 }" :disabled="busy"
          placeholder="告诉我你想怎么优化提示词" aria-label="优化要求" @keydown.ctrl.enter.prevent="send" />
        <el-button type="primary" circle :loading="!!sending" :disabled="busy || !request.trim()" aria-label="发送" title="发送" @click="send">
          <template #icon>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path d="m3 10 18-7-7 18-3-8-8-3Zm8 3L21 3" />
            </svg>
          </template>
        </el-button>
      </div>
    </div>
    <template v-if="mode !== 'refine'" #footer>
      <div v-if="conflict" class="versionNotice" role="alert">
        文件已变更。读取最新版本会保留当前草稿，核对后再保存。
        <el-button size="small" :disabled="busy" @click="reload">读取最新版本</el-button>
      </div>
      <div v-else-if="reviewing" class="versionNotice" role="status">
        <template v-if="creating">已读取最新剧集。保存将追加当前片段。</template>
        <template v-else-if="currentClip">
          最新片段 · {{ currentClip.duration }} 秒
          <p>{{ currentClip.content }}</p>
          <p v-if="mode === 'prompt'">{{ promptPreview(ctx, episode, currentClip.prompt) }}</p>
          确认合并只会提交你修改的字段。取消可保留磁盘版本。
        </template>
        <template v-else>该片段已被移除，请复制需要保留的草稿后关闭。</template>
      </div>
      <el-button :disabled="saving" @click="close">{{ readOnly ? "关闭" : "取消" }}</el-button>
      <el-button v-if="!readOnly" type="primary" :loading="saving" :disabled="busy || !ready || conflict || !currentClip" @click="save">
        {{ reviewing ? "确认合并" : mode === "duration" ? "确定" : version ? "应用此版本" : "保存" }}
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowReactive, watch } from "vue";
import { ElButton, ElDialog, ElInput, ElInputNumber, ElMessageBox, ElOption, ElPopover, ElRadioButton, ElRadioGroup, ElSelect, ElSplitter, ElSplitterPanel } from "element-plus";
import type { PanelPromptPart } from "@toonflow/panel-scaffold/runtime";
import { notify } from "./notify";
import { promptPreview, refinePrompt, saveClip, videoDurations } from "./storyboard";
import { clipBusy, errorText, saveEdit } from "./studioSession";
import { StudioConflict } from "./documents";
import { textModelHint, type Clip, type Episode, type StudioContext } from "./studioTypes";
import scriptEditor from "./scriptEditor.vue";
import clipMedia from "./clipMedia.vue";
import clipPrompt from "./clipPrompt.vue";

const props = defineProps<{ ctx: StudioContext; episode: Episode; clip: Clip; mode: "script" | "prompt" | "refine" | "duration"; active: boolean }>();
const emit = defineEmits<{ closed: [] }>();
const { ctx, episode, clip, mode } = props;
const visible = ref(true);
const creating = !episode.clips.includes(clip);
const recovered = mode === "prompt" ? ctx.unsavedPrompts.get(clip) : undefined;
const conflict = ref(recovered?.conflict ?? false);
const reviewing = ref(false);
const currentClip = computed(() => creating ? clip : episode.clips.find(item => item.id === clip.id));
const saving = ref(false);
// 生成期间打开的窗口只供查看，完成后也不允许把打开时的旧内容写回。
const readOnly = mode === "prompt" && clipBusy(ctx, clip, "prompt");
const number = String(episode.clips.indexOf(clip) + 1).padStart(2, "0");
const title = {
  script: creating ? "添加分镜" : "编辑剧集片段",
  prompt: (readOnly ? "查看提示词" : "编辑提示词") + " · 片段 " + number,
  refine: "AI 优化提示词 · 片段 " + number,
  duration: "编辑时长",
}[mode];
const width = mode === "duration" ? "min(360px, 94vw)" : mode === "prompt" ? "95vw" : "min(94vw, max(620px, 50vw))";
const busy = computed(() => saving.value || readOnly || (creating
  ? ctx.busy || ctx.running.has(episode)
  : !!currentClip.value && clipBusy(ctx, currentClip.value, mode === "prompt" || mode === "refine" ? "prompt" : "edit")));
const query = window.matchMedia("(max-width: 760px)");
const narrow = ref(query.matches);
function resize() { narrow.value = query.matches; }
query.addEventListener("change", resize);
onBeforeUnmount(() => query.removeEventListener("change", resize));

const content = ref(clip.content);
const duration = ref(clip.duration);
const editDuration = creating || mode === "duration";
const durationOptions = ref<number[]>();
const durationError = ref("");
const durationRetry = ref(0);
const unsupportedDuration = computed(() => !!durationOptions.value?.length && !durationOptions.value.includes(duration.value));

if (editDuration) {
  watch([() => ctx.models, durationRetry], async ([models], _, onCleanup) => {
    durationError.value = "";
    if (!models.video) {
      durationOptions.value = [];
      return;
    }
    durationOptions.value = undefined;
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    try {
      const options = await videoDurations({ ...ctx, models, signal: controller.signal });
      if (!controller.signal.aborted) durationOptions.value = options;
    } catch (error) {
      if (controller.signal.aborted) return;
      durationError.value = errorText(error) || "无法读取可用时长";
      durationOptions.value = [];
    }
  }, { immediate: true });
}
const editor = ref<InstanceType<typeof clipPrompt>>();
const version = ref(0);
const versions = computed(() => [recovered?.prompt ?? clip.prompt, ...clip.promptHistory]);
const drafts = shallowReactive(new Map<number, PanelPromptPart[]>());
const ready = computed(() => (mode === "duration" || !!content.value.trim())
  && (!editDuration || (!!durationOptions.value && !unsupportedDuration.value && Number.isFinite(duration.value) && duration.value > 0)));

function versionLabel(index: number) {
  const label = index ? "历史版本 " + (versions.value.length - index) : "当前版本";
  return index !== version.value && drafts.has(index) ? label + " · 未保存" : label;
}

function changeVersion(index: number) {
  if (saving.value || version.value === index) return;
  // 切换时保留原始编辑片段，避免转成存档文本时丢掉末尾换行和空格。
  const draft = !readOnly && editor.value?.readDraft();
  if (draft) drafts.set(version.value, draft);
  else drafts.delete(version.value);
  version.value = index;
}

function hasOtherDrafts() {
  return [...drafts.keys()].some(index => index !== version.value);
}

async function close() {
  if (saving.value) return;
  const discard = reviewing.value && recovered && currentClip.value;
  const changed = mode === "refine" ? !!request.value.trim()
    : discard || content.value !== clip.content || duration.value !== clip.duration || editor.value?.readDraft() || hasOtherDrafts();
  if (!readOnly && changed && !await ElMessageBox.confirm("还有未保存的修改，确定放弃吗？", "放弃修改", {
    confirmButtonText: "放弃修改", cancelButtonText: "继续编辑", type: "warning", autofocus: false,
  }).then(() => true, () => false)) return;
  if (discard) ctx.unsavedPrompts.delete(discard);
  visible.value = false;
}

function reload() {
  return ctx.run(async job => {
    await job.reloadDocument(episode);
    job.signal.throwIfAborted();
    reviewing.value = true;
    conflict.value = false;
  });
}

async function save() {
  const target = currentClip.value;
  if (!ready.value || busy.value || conflict.value || !target) return;
  if (hasOtherDrafts() && !await ElMessageBox.confirm("只会保存所选版本，其他版本的未保存修改将丢失。", "确认保存", {
    confirmButtonText: "仅保存所选版本", cancelButtonText: "继续编辑", type: "warning", autofocus: false,
  }).then(() => true, () => false)) return;
  const text = content.value.trim();
  const prompt = editor.value?.read();
  saving.value = true;
  try {
    await ctx.run(async job => {
      try {
        if (creating) {
          await saveEdit(job, episode, { clips: [...episode.clips, { ...clip, content: text, duration: duration.value }] });
        } else {
          const changes: Partial<Clip> = {};
          if (mode === "duration") changes.duration = duration.value;
          else if (!reviewing.value || content.value !== clip.content) changes.content = text;
          if (prompt !== undefined && prompt !== clip.prompt) changes.prompt = prompt;
          await saveClip(job, episode, target, changes);
          if (mode === "prompt") ctx.unsavedPrompts.delete(target);
        }
      } catch (error) {
        if (!(error instanceof StudioConflict)) throw error;
        conflict.value = true;
        return;
      }
      visible.value = false;
      notify("success", "更新成功");
    }, creating ? undefined : { clips: [target], kind: "edit" });
  } finally {
    saving.value = false;
  }
}

const request = ref("");
const sending = ref("");
const messages = ref<HTMLElement>();
const refinements = computed(() => [...(clip.refinements ?? [])].reverse());
const references = computed(() => mode !== "refine" ? [] : [
  { label: "分镜原文", text: clip.content },
  { label: "分镜提示词", text: promptPreview(ctx, episode, clip.prompt) },
]);

function scrollHistory() {
  void nextTick(() => {
    if (messages.value) messages.value.scrollTop = messages.value.scrollHeight;
  });
}

async function send() {
  const input = request.value;
  const text = input.trim();
  if (!text || busy.value) return;
  if (!ctx.models.prompt) return notify("warning", textModelHint);
  await ctx.run(async job => {
    if (!await job.confirmText("AI 优化提示词", episode.name + " · 片段 " + number)) return;
    request.value = "";
    sending.value = text;
    scrollHistory();
    try {
      await refinePrompt(job, episode, clip, text);
    } catch (error) {
      request.value = input;
      throw error;
    } finally {
      sending.value = "";
      scrollHistory();
    }
  }, { clips: [clip], kind: "prompt" });
}

function apply(prompt: string) {
  if (busy.value) return;
  void ctx.run(async job => {
    await saveClip(job, episode, clip, { prompt });
    notify("success", "已应用到分镜");
    visible.value = false;
  }, { clips: [clip], kind: "edit" });
}
</script>

<style scoped lang="scss">
.versionNotice {
  margin-bottom: 12px; max-height: 24vh; overflow: auto; overflow-wrap: anywhere; text-align: left; line-height: 1.7;
  p { margin: 4px 0; white-space: pre-wrap; }
}
.durationField {
  display: flex; align-items: center; flex-wrap: wrap; gap: 8px;
  .el-input-number, .el-select { width: 100%; }
  &.creating {
    margin-top: 12px;
    .el-input-number, .el-select { width: min(100%, 160px); }
  }
  .durationWarning {
    flex-basis: 100%; color: var(--el-color-warning); font-size: 13px; line-height: 1.6; overflow-wrap: anywhere;
    .el-button { margin-inline-start: 6px; }
  }
}
.promptEditLayout {
  height: min(78dvh, max(140px, calc(var(--appContentHeight, 100dvh) - 198px)));
  section {
    box-sizing: border-box; display: flex; flex-direction: column; gap: 8px;
    height: 100%; min-width: 0; padding: 0 8px;
    h3 {
      display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px;
      flex: none; margin: 0; line-height: 24px; color: var(--el-text-color-primary); font-size: 16px; font-weight: 600;
      .el-select { width: min(138px, 100%); font-weight: 400; }
    }
    .editorBody, .clipPrompt, .clipMedia { flex: 1; min-height: 0; height: auto; }
    .promptEmpty {
      display: grid; place-items: center; flex: 1; border-radius: var(--ui-radius);
      border: 1px solid var(--el-border-color-lighter);
      color: var(--el-text-color-secondary); background: var(--el-fill-color-lighter); font-size: 13px;
    }
    @media (max-width: 760px) {
      padding: 4px 0;
      :deep(.editorBody .scriptEditor) { min-height: 52px; }
      :deep(.editorBody .scriptEditor textarea), :deep(.editorBody .scriptEditor .mirror) {
        padding: 8px 10px;
        scrollbar-width: thin;
      }
    }
  }
}
.refText { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 14px; line-height: 1.7; max-height: min(320px, 50dvh); overflow: auto; }
.refineBody {
  display: flex; flex-direction: column; gap: 12px;
  .references {
    display: flex; align-items: center; flex-wrap: wrap; gap: 8px;
    .el-button { margin: 0; }
  }
  .el-button--small {
    border-radius: var(--ui-radius-small);
    @media (any-pointer: coarse) { min-height: 32px; }
  }
  .messages {
    display: flex; flex-direction: column; gap: 16px; max-height: 50dvh; overflow: auto;
    &:empty { display: none; }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
    .userRow, .replyRow {
      display: flex; flex-direction: column; gap: 6px; align-items: flex-start;
      small { color: var(--el-text-color-secondary); font-size: 13px; }
      p {
        margin: 0; color: var(--el-text-color-primary); font-size: 14px;
        white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.7;
        &[role="alert"] { color: var(--el-color-danger); }
      }
    }
    .userRow {
      align-items: flex-end;
      p {
        max-width: 80%; padding: 6px 12px; border-radius: var(--ui-radius);
        background: color-mix(in srgb, var(--el-text-color-secondary) 12%, var(--el-bg-color));
      }
    }
  }
  .sender {
    display: flex; flex-direction: column; gap: 8px; align-items: flex-end;
    padding: 12px; background: var(--el-fill-color-lighter);
    border: 1px solid var(--el-border-color-lighter); border-radius: var(--ui-radius-large);
    :deep(.el-textarea__inner) { box-shadow: none; background: transparent; padding: 0; line-height: 1.7; }
    &:focus-within { border-color: var(--el-color-primary); }
  }
}
</style>
