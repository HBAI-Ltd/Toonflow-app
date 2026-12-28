<template>
  <el-dialog v-model="visible" class="dramaEditorDialog shortDramaPrompts" title="提示词设置" width="980px"
    appendToBody alignCenter :closeOnClickModal="false" :showClose="!saving" :closeOnPressEscape="!saving"
    :beforeClose="cancel" @closed="emit('closed')">
    <div class="promptLayout">
      <nav class="promptList" aria-label="提示词模板">
        <button v-for="key in promptKeys" :key="key" type="button" :aria-pressed="current === key" @click="current = key">
          {{ promptNames[key] }}
          <span v-if="draft[key] !== initial[key]" class="changed" aria-label="未保存"></span>
        </button>
      </nav>
      <div class="promptEditor">
        <header class="editorHeader">
          <h3>{{ promptNames[current] }}</h3>
          <el-select v-model="current" class="mobileList" aria-label="提示词模板">
            <el-option v-for="key in promptKeys" :key="key" :value="key" :label="promptNames[key]" />
          </el-select>
          <el-button text :disabled="saving || draft[current] === defaultPrompts[current]" @click="draft[current] = defaultPrompts[current]">恢复默认</el-button>
        </header>
        <el-input :key="current" v-model="draft[current]" class="editorText" type="textarea" resize="none"
          :disabled="saving" :aria-label="promptNames[current]" spellcheck="false" />
      </div>
    </div>
    <template #footer>
      <div class="dialogActions">
        <span class="scopeHint">所有短剧项目共用这些提示词</span>
        <el-button :disabled="saving" @click="cancel">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">保存</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, getCurrentScope, ref } from "vue";
import { ElButton, ElDialog, ElInput, ElMessageBox, ElOption, ElSelect } from "element-plus";
import { notify } from "./notify";
import { usePanel } from "@toonflow/panel-scaffold/runtime";
import { defaultPrompts } from "./prompts";
import { promptKeys, promptNames, savePrompts, type PromptKey, type StudioPrompts } from "./studioData";

const props = defineProps<{ initial: StudioPrompts }>();
const emit = defineEmits<{ closed: [] }>();
const { db } = usePanel();
const scope = getCurrentScope()!;
const visible = ref(true);
const saving = ref(false);
const current = ref<PromptKey>("episodeRegex");
const draft = ref({ ...props.initial });
const dirty = computed(() => promptKeys.some(key => draft.value[key] !== props.initial[key]));

async function cancel() {
  if (saving.value) return;
  if (dirty.value) {
    try {
      await ElMessageBox.confirm("提示词还没有保存，确定放弃修改吗？", "放弃修改", {
        confirmButtonText: "放弃修改", cancelButtonText: "继续编辑", type: "warning",
      });
    } catch { return; }
  }
  visible.value = false;
}

async function save() {
  if (saving.value) return;
  saving.value = true;
  try {
    await savePrompts(db, props.initial, draft.value);
    visible.value = false;
  } catch (error) {
    if (scope.active) notify("error", error instanceof Error ? error.message : "无法保存提示词");
  } finally { saving.value = false; }
}
</script>

<style lang="scss">
.dramaEditorDialog.shortDramaPrompts.el-dialog {
  container-type: inline-size;
  height: 704px;

  .el-dialog__body {
    flex: 1;
    padding: 0;

    .promptLayout {
      display: grid;
      grid-template-columns: 188px minmax(0, 1fr);
      height: 100%;
      min-height: 168px;

      .promptList {
        padding: 16px 12px;
        overflow: auto;
        overscroll-behavior: contain;
        border-inline-end: 1px solid var(--el-border-color-lighter);

        button {
          display: flex;
          align-items: center;
          gap: 8px;
          width: 100%;
          min-height: 40px;
          padding: 8px 12px;
          margin-bottom: 4px;
          font: inherit;
          font-size: 14px;
          line-height: 1.5;
          text-align: start;
          color: var(--el-text-color-regular);
          background: transparent;
          border: 0;
          border-radius: var(--ui-radius);
          cursor: pointer;
          &:hover { background: var(--el-fill-color-light); }
          &[aria-pressed="true"] { background: var(--el-color-primary-light-9); color: var(--el-color-primary); }
          &:focus-visible { outline: 2px solid var(--el-color-primary); }
          .changed { flex: none; width: 6px; height: 6px; margin-inline-start: auto; border-radius: 50%; background: var(--el-color-primary); }
        }
      }
      .promptEditor {
        display: grid;
        grid-template-rows: auto minmax(0, 1fr);
        gap: 12px;
        padding: 16px var(--dialogInset);
        min-height: 0;
        min-width: 0;

        .editorHeader {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;

          h3 { margin: 0; font-size: 16px; font-weight: 600; color: var(--el-text-color-primary); }
          .mobileList { display: none; }
        }
        .editorText .el-textarea__inner {
          height: 100%;
          padding: 12px 16px;
          font-size: 14px;
          line-height: 1.75;
          overscroll-behavior: contain;
        }
      }

      @container (max-width: 656px) {
        grid-template-columns: minmax(0, 1fr);
        .promptList, .promptEditor .editorHeader h3 { display: none; }
        .promptEditor .editorHeader .mobileList { display: block; min-width: 0; max-width: 200px; }
      }
    }
  }

  .dialogActions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    .el-button { margin: 0; }
    .scopeHint {
      margin-inline-end: auto;
      color: var(--el-text-color-secondary);
      font-size: 13px;
      line-height: 1.5;
      text-align: start;
    }
    @container (max-width: 396px) {
      flex-wrap: wrap;
      .scopeHint { width: 100%; }
    }
  }
}
</style>
