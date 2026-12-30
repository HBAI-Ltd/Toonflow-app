<template>
  <el-dialog v-model="visible" class="dramaEditorDialog dramaScriptImport" title="上传剧本"
    width="min(calc(100% - 24px), max(620px, 50vw))" appendToBody alignCenter
    :beforeClose="cancel" :showClose="!saving" :closeOnClickModal="!saving" :closeOnPressEscape="!saving" @closed="emit('closed')">
    <ol class="steps" aria-label="上传步骤">
      <li :aria-current="!preview ? 'step' : undefined">1　导入剧本</li>
      <li :aria-current="preview ? 'step' : undefined">2　分集校对</li>
    </ol>
    <div v-if="!preview" class="scriptSource">
      <div class="ruleRow">
        <label for="dramaEpisodeRule">剧本拆分正则</label>
        <el-input id="dramaEpisodeRule" v-model="rule" clearable :disabled="busy" placeholder="自定义剧本拆分正则"
          :class="{ invalid: ruleError }" :aria-invalid="!!ruleError" />
        <el-button type="primary" :disabled="busy" :loading="recognizing" title="仅发送剧本前 2000 字" @click="recognizeRule">AI 解析正则</el-button>
      </div>
      <p v-if="ruleError" class="ruleError" role="alert">{{ ruleError }}</p>
      <input ref="picker" type="file" accept=".txt,.docx" hidden @change="chooseFile" />
      <button type="button" class="fileDrop" :class="{ dragging }" :disabled="busy" @click="picker?.click()"
        @dragover.prevent="dragging = !busy" @dragleave="dragging = false" @drop.prevent="dropFile">
        <studioIcon name="upload" />
        <span>{{ reading ? "正在读取剧本…" : "拖拽剧本文件到此处或点击上传" }}</span>
        <small>{{ fileName || "支持 .txt、.docx 格式，文件大小不超过 10 MB" }}</small>
      </button>
      <el-divider>或</el-divider>
      <label for="dramaScriptText">直接粘贴剧本内容</label>
      <el-input id="dramaScriptText" v-model="text" type="textarea" resize="none" :rows="8" :disabled="busy" placeholder="请输入剧本内容" />
      <div class="footerInfo" role="status">
        <span>{{ text.length }} 字符</span>
        <span v-if="splitting">正在解析…</span>
        <span v-else>已解析 {{ parsed.length }} 集</span>
      </div>
    </div>
    <div v-else :key="page" class="episodePreview" :class="{ paged: episodes.length > pageSize }">
      <table aria-label="剧本分集">
        <thead>
          <tr>
            <th class="selection">
              <el-checkbox :modelValue="pageSelected === pageItems.length && !!pageItems.length" :disabled="saving || !pageItems.length"
                :indeterminate="!!pageSelected && pageSelected < pageItems.length" :aria-label="pageLabel" :title="pageLabel"
                @change="toggle(pageItems, $event)"><span v-if="episodes.length > pageSize">本页</span></el-checkbox>
            </th>
            <th class="number">集</th>
            <th class="name">名称</th>
            <th>
              <div class="contentCell">
                <span>内容</span>
                <el-button text :disabled="saving" title="新增一集" aria-label="新增一集" @click="addEpisode"><studioIcon name="plus" /></el-button>
              </div>
            </th>
          </tr>
        </thead>
        <tbody ref="rows">
          <tr v-for="episode in pageItems" :key="episode.index" :class="{ selected: episode.selected }">
            <td class="selection">
              <el-checkbox v-model="episode.selected" :disabled="saving" :aria-label="'勾选第' + episode.index + '集'" />
            </td>
            <td>{{ episode.index }}</td>
            <td>
              <el-input v-if="editingName === episode" ref="nameInputs" v-model="episode.name" clearable size="small"
                aria-label="剧集名称" :disabled="saving" @input="edited = true" @blur="editingName = undefined"
                @keydown.enter="finishName" />
              <button v-else type="button" class="cellText" :title="episode.name" :disabled="saving" :aria-label="'编辑名称 ' + episode.name"
                @click="editName(episode)">{{ episode.name.trim() || '未命名' }}</button>
            </td>
            <td>
              <div class="contentCell">
                <button type="button" class="cellText" :title="'编辑第' + episode.index + '集内容'" :disabled="saving"
                  :aria-label="'编辑第' + episode.index + '集内容'" @click="openContent(episode)">{{ excerpt(episode.content) }}</button>
                <el-button text class="remove" :disabled="saving" title="移除此集" :aria-label="'移除第' + episode.index + '集'"
                  @click="removeEpisode(episode)"><studioIcon name="trash" /></el-button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <template #footer>
      <div v-if="preview" class="previewActions">
        <div v-if="episodes.length > pageSize" class="pageActions">
          <el-checkbox :modelValue="selected.length === episodes.length" :disabled="saving"
            :indeterminate="!!selected.length && selected.length < episodes.length" @change="toggle(episodes, $event)">跨页全选</el-checkbox>
          <el-pagination v-model:currentPage="page" :disabled="saving" :pageSize="pageSize" :total="episodes.length"
            :pagerCount="5" layout="prev, pager, next" size="small" aria-label="剧集预览分页" />
        </div>
        <span class="selectedInfo" role="status">已选 {{ selected.length }} / {{ episodes.length }} 集<span>{{ selectedLength }} 字</span></span>
        <el-button :disabled="saving" @click="preview = false">上一步</el-button>
        <el-button type="primary" :loading="saving" :disabled="!selected.length" @click="save">保存</el-button>
      </div>
      <el-button v-else type="primary" :disabled="busy || !parsed.length" @click="showPreview">下一步</el-button>
    </template>
    <el-dialog v-model="showContent" class="dramaEditorDialog dramaScriptContent" :title="editingContent ? '编辑第' + editingContent.index + '集内容' : '编辑内容'"
      width="min(calc(100% - 24px), max(500px, 40vw))" appendToBody alignCenter :closeOnClickModal="false" :beforeClose="closeContent" destroyOnClose>
      <el-input v-model="contentDraft" type="textarea" resize="none" aria-label="剧集正文" placeholder="请输入内容"
        :autosize="{ minRows: 12, maxRows: 20 }" />
      <template #footer>
        <el-button @click="closeContent">取消</el-button>
        <el-button type="primary" @click="confirmContent">确定</el-button>
      </template>
    </el-dialog>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, getCurrentScope, nextTick, onScopeDispose, ref, shallowRef, watch } from "vue";
import { ElButton, ElCheckbox, ElDialog, ElDivider, ElInput, ElMessageBox, ElPagination } from "element-plus";
import { useAssetPage } from "./assetLists";
import { notify } from "./notify";
import studioIcon from "./studioIcon.vue";
import { readScript, splitScript, type ImportedEpisode, type ParsedEpisode } from "./scriptImport";

type EpisodeDraft = ParsedEpisode & { selected: boolean };
const props = defineProps<{
  importEpisodes: (episodes: ImportedEpisode[]) => Promise<void>;
  parseRule: (script: string, signal: AbortSignal) => Promise<string | undefined>;
}>();
const emit = defineEmits<{ closed: [] }>();
const scope = getCurrentScope()!;
const visible = ref(true);
const picker = ref<HTMLInputElement>();
const text = ref("");
const rule = ref("");
const ruleError = ref("");
const fileName = ref("");
const dragging = ref(false);
const reading = ref(false);
const recognizing = ref(false);
const importSession = new AbortController();
onScopeDispose(() => importSession.abort());
const splitting = ref(false);
const saving = ref(false);
const busy = computed(() => reading.value || recognizing.value || saving.value);
const preview = ref(false);
const parsed = shallowRef<ParsedEpisode[]>([]);
const episodes = ref<EpisodeDraft[]>([]);
const pageSize = 20;
const { page, items: pageItems, list: rows, reveal } = useAssetPage(computed(() => episodes.value), pageSize);
const pageLabel = computed(() => episodes.value.length > pageSize ? "全选本页" : "全选");
const pageSelected = computed(() => pageItems.value.filter(episode => episode.selected).length);
const selected = computed(() => episodes.value.filter(episode => episode.selected));
const selectedLength = computed(() => selected.value.reduce((total, episode) => total + episode.content.length, 0));
const edited = ref(false);
const nameInputs = ref<InstanceType<typeof ElInput>[]>([]);
const editingName = ref<EpisodeDraft>();
const editingContent = ref<EpisodeDraft>();
const showContent = ref(false);
const contentDraft = ref("");
let lastText = "";
let lastRule = "";

// 第一步的实时解析与第二步的校对稿分开，返回修改规则时先保留已校对的内容。
watch([text, rule], ([source, pattern], _, onCleanup) => {
  parsed.value = [];
  ruleError.value = "";
  const controller = new AbortController();
  splitting.value = true;
  const timer = window.setTimeout(async () => {
    try {
      const result = await splitScript(source, pattern, controller.signal);
      if (!controller.signal.aborted) parsed.value = result;
    } catch (cause) {
      if (!controller.signal.aborted) ruleError.value = cause instanceof Error ? cause.message : "剧本解析失败";
    } finally {
      if (!controller.signal.aborted) splitting.value = false;
    }
  }, pattern.trim() ? 150 : 0);
  onCleanup(() => {
    window.clearTimeout(timer);
    controller.abort();
  });
});

function report(error: unknown) {
  if (scope.active && visible.value) notify("error", error instanceof Error ? error.message : "上传剧本失败");
}

async function confirmChange(message: string, action: string) {
  try {
    await ElMessageBox.confirm(message, action, { confirmButtonText: action, cancelButtonText: "取消", type: "warning" });
    return scope.active && visible.value;
  } catch { return false; }
}

async function cancel() {
  if (saving.value) return;
  const message = recognizing.value ? "关闭将停止解析并放弃本次导入，已提交的模型请求仍可能计费。确定关闭吗？"
    : "关闭后不会保存本次导入的内容，确定放弃吗？";
  if ((text.value.trim() || edited.value) && !await confirmChange(message, "放弃导入")) return;
  importSession.abort();
  visible.value = false;
}

function chooseFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (file) void loadFile(file);
}

function dropFile(event: DragEvent) {
  dragging.value = false;
  const files = event.dataTransfer?.files;
  if (!files?.length || busy.value) return;
  if (files.length > 1) return notify("warning", "请一次导入一个剧本文件");
  void loadFile(files[0]);
}

async function loadFile(file: File) {
  if (busy.value) return;
  reading.value = true;
  try {
    const content = await readScript(file);
    if (!scope.active || !visible.value) return;
    if (text.value.trim() && content !== text.value && !await confirmChange("选择的文件将替换当前剧本正文，是否继续？", "替换正文")) return;
    text.value = content;
    fileName.value = file.name;
  } catch (error) { report(error); }
  finally { reading.value = false; }
}

async function recognizeRule() {
  if (busy.value) return;
  if (!text.value.trim()) return notify("warning", "请先粘贴或上传剧本内容");
  recognizing.value = true;
  try {
    const result = await props.parseRule(text.value.slice(0, 2000), importSession.signal);
    if (result === undefined || !scope.active || !visible.value) return;
    const value = result.trim().replace(/^```[^\n]*\n([\s\S]*?)\n?```$/, "$1").trim();
    if (!value || value === '""') throw new Error("未能识别出拆分规则，请手动填写正则");
    rule.value = value;
  } catch (error) { report(error); }
  finally { recognizing.value = false; }
}

async function showPreview() {
  if (busy.value || !parsed.value.length) return;
  if (text.value !== lastText || rule.value !== lastRule) {
    if (edited.value && !await confirmChange("重新分集会替换已校对的内容，是否继续？", "重新分集")) return;
    episodes.value = parsed.value.map(episode => ({ ...episode, selected: false }));
    page.value = 1;
    edited.value = false;
    lastText = text.value;
    lastRule = rule.value;
  }
  preview.value = true;
}

function excerpt(content: string) {
  const text = content.trimStart();
  if (!text) return "请输入内容";
  return text.slice(0, 120).replace(/\s+/g, " ") + (text.length > 120 ? "…" : "");
}

function toggle(items: EpisodeDraft[], value: boolean | string | number) {
  for (const episode of items) episode.selected = !!value;
}

async function editName(episode: EpisodeDraft) {
  await reveal(episode);
  editingName.value = episode;
  await nextTick();
  nameInputs.value[0]?.focus();
  nameInputs.value[0]?.select();
}

function finishName(event: Event) {
  if (event instanceof KeyboardEvent && !event.isComposing) nameInputs.value[0]?.blur();
}

function openContent(episode: EpisodeDraft) {
  editingContent.value = episode;
  contentDraft.value = episode.content;
  showContent.value = true;
}

async function closeContent() {
  if (contentDraft.value !== editingContent.value?.content && !await confirmChange("正文有未保存的修改，确定放弃吗？", "放弃修改")) return;
  showContent.value = false;
}

function confirmContent() {
  if (editingContent.value && editingContent.value.content !== contentDraft.value) {
    editingContent.value.content = contentDraft.value;
    edited.value = true;
  }
  showContent.value = false;
}

function addEpisode() {
  const numbers = new Set(episodes.value.map(item => item.index));
  const names = new Set(episodes.value.map(item => item.name));
  let index = episodes.value.length + 1;
  while (numbers.has(index) || names.has(`第${index}集`)) index++;
  episodes.value.push({ index, name: `第${index}集`, content: "", selected: true });
  edited.value = true;
  void editName(episodes.value[episodes.value.length - 1]);
}

async function removeEpisode(episode: EpisodeDraft) {
  if (!await confirmChange("仅从本次导入预览中移除此集，是否继续？", "移除此集")) return;
  episodes.value.splice(episodes.value.indexOf(episode), 1);
  edited.value = true;
}

async function save() {
  if (saving.value || !selected.value.length) return;
  const invalid = selected.value.find(item => !item.name.trim() || !item.content.trim());
  if (invalid) {
    notify("warning", "请补齐选中剧集的名称和正文，或取消勾选");
    if (!invalid.name.trim()) await editName(invalid);
    else {
      await reveal(invalid);
      openContent(invalid);
    }
    return;
  }
  saving.value = true;
  try {
    await props.importEpisodes(selected.value.map(({ name, content }) => ({ name: name.trim(), content: content.trim() })));
    notify("success", "保存成功");
    visible.value = false;
  } catch (error) { report(error); }
  finally { saving.value = false; }
}
</script>

<style lang="scss">
.dramaScriptImport.el-dialog, .dramaScriptContent.el-dialog {
  .el-input, .el-textarea {
    --el-input-bg-color: var(--el-fill-color-lighter);
    --el-input-border-color: var(--el-border-color-lighter);
  }
  .el-textarea__inner { padding: 14px; line-height: 1.7; }
}

.dramaEditorDialog.dramaScriptImport.el-dialog > .el-dialog__body {
  container-type: inline-size;
  padding-top: 0;
  &:has(.episodePreview) { display: flex; flex-direction: column; }
  button:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
  .steps {
    display: flex;
    flex: none;
    list-style: none;
    margin: 0;
    padding: 0;
    color: var(--el-text-color-secondary);
    border-bottom: 1px solid var(--el-border-color-lighter);
    li { padding: 12px; line-height: 20px; }
    li[aria-current] { font-weight: 500; color: var(--el-color-primary); border-bottom: 2px solid currentColor; }
  }
  .scriptSource {
    padding-top: 16px;
    label { color: var(--el-text-color-primary); font-weight: 500; }
    .ruleRow {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr) auto;
      align-items: center;
      gap: 8px;
      .invalid .el-input__wrapper { box-shadow: inset 0 0 0 1px var(--el-color-danger); }
      @container (max-width: 460px) {
        grid-template-columns: minmax(0, 1fr) auto;
        label { grid-column: 1 / -1; }
      }
      @container (max-width: 320px) { grid-template-columns: minmax(0, 1fr); }
    }
    .ruleError { color: var(--el-color-danger); font-size: 13px; margin: 6px 0 0; overflow-wrap: anywhere; }
    .fileDrop {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 8px;
      width: 100%;
      min-height: 120px;
      margin-top: 16px;
      padding: 16px;
      color: var(--el-text-color-regular);
      font: inherit;
      line-height: 1.5;
      border: 1px dashed var(--el-border-color);
      border-radius: var(--ui-radius-large);
      background: var(--el-fill-color-lighter);
      cursor: pointer;
      > * { pointer-events: none; }
      svg { font-size: 28px; color: var(--el-color-primary); }
      span { font-weight: 500; color: var(--el-text-color-primary); }
      small { color: var(--el-text-color-secondary); font-size: 13px; overflow-wrap: anywhere; }
      &:enabled:hover, &.dragging { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
      &:disabled { opacity: 0.6; cursor: wait; }
    }
    .el-divider { margin-block: 20px; border-color: var(--el-border-color-lighter); }
    .el-divider__text { font-size: 13px; color: var(--el-text-color-secondary); }
    .el-textarea { margin-top: 8px; }
    .footerInfo {
      display: flex;
      flex-wrap: wrap;
      gap: 4px 12px;
      justify-content: space-between;
      margin-top: 8px;
      font-size: 13px;
      font-variant-numeric: tabular-nums;
      color: var(--el-text-color-secondary);
    }
  }
  .episodePreview {
    min-height: 0;
    overflow: auto;
    scrollbar-width: thin;
    scroll-padding-block-start: 44px;
    &.paged {
      height: min(56dvh, 560px);
      table .selection { width: 64px; }
      .selection .el-checkbox__label { font-size: 12px; padding-inline-start: 4px; }
    }
    table {
      width: 100%;
      border-spacing: 0;
      table-layout: fixed;
      th, td {
        padding: 4px 8px;
        border-bottom: 1px solid var(--el-border-color-lighter);
        text-align: start;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      th {
        position: sticky;
        top: 0;
        z-index: 1;
        font-size: 13px;
        font-weight: 500;
        color: var(--el-text-color-regular);
        background: var(--el-bg-color-overlay);
      }
      .selection {
        width: 48px; text-align: center;
        .el-checkbox { display: flex; justify-content: center; }
        .el-checkbox__label:empty { display: none; }
      }
      .number { width: 56px; }
      .name { width: 200px; }
      .contentCell {
        display: flex;
        align-items: center;
        justify-content: space-between;
        .el-button {
          flex: none; padding: 0; width: 28px; height: 28px; border-radius: var(--ui-radius-small);
          font-size: 16px; color: var(--el-text-color-secondary);
        }
        .remove:enabled:hover { color: var(--el-color-danger); }
      }
      .cellText {
        display: block;
        width: 100%;
        min-width: 0;
        min-height: 32px;
        padding: 0;
        border: none;
        background: none;
        font: inherit;
        color: inherit;
        text-align: start;
        cursor: pointer;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        &:enabled:hover { color: var(--el-color-primary); }
        &:disabled { cursor: wait; }
      }
      tbody tr.selected { background: var(--el-color-primary-light-9); }
      tbody tr:not(.selected):hover, tbody tr:not(.selected):focus-within { background: var(--el-fill-color-lighter); }
      @media (hover: hover) and (pointer: fine) {
        tbody tr:not(:hover, :focus-within) .remove { opacity: 0; }
      }
      @media (any-pointer: coarse) {
        tbody tr:not(:hover, :focus-within) .remove { opacity: 1; }
        .contentCell .el-button { width: 36px; height: 36px; }
        .cellText, .selection .el-checkbox { min-height: 36px; }
      }
      @container (max-width: 540px) {
        th, td { padding-inline: 4px; }
        .selection { width: 36px; }
        .number { width: 40px; }
        .name { width: 30%; }
      }
    }
  }
}

.dramaScriptImport.el-dialog > .el-dialog__footer {
  .previewActions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    .pageActions {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 4px 8px;
      width: 100%;
      .el-checkbox { margin: 0; }
      .el-pagination { max-width: 100%; overflow-x: auto; }
    }
    .selectedInfo {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 2px 12px;
      flex: 1 1 96px;
      text-align: start;
      font-size: 13px;
      line-height: 1.5;
      font-variant-numeric: tabular-nums;
      color: var(--el-text-color-regular);
      span { color: var(--el-text-color-secondary); }
    }
    .el-button { margin: 0; }
  }
}
</style>
