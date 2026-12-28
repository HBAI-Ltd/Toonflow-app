<template>
  <el-dialog v-model="visible" class="dramaEditorDialog shortDramaProjectDialog" title="新建项目" width="840px"
    appendToBody alignCenter :closeOnClickModal="false" :closeOnPressEscape="!busy" :showClose="!busy" @closed="emit('closed')">
    <div class="projectFields">
      <div class="projectField">
        <label for="dramaProjectName">项目名称</label>
        <el-input id="dramaProjectName" v-model="projectName" size="large" clearable :disabled="busy" />
      </div>
      <div class="projectField">
        <span id="dramaFolderLabel">项目文件夹</span>
        <button type="button" class="folderButton" :title="folder.directoryLabel" :disabled="busy"
          aria-labelledby="dramaFolderLabel dramaFolderValue" @click="emit('chooseFolder')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">
            <path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
          </svg>
          <span id="dramaFolderValue"><bdi>{{ folder.directoryLabel }}</bdi></span>
        </button>
      </div>
    </div>
    <section class="styleSection" aria-labelledby="dramaStyleTitle">
      <div class="styleHeader">
        <h3 id="dramaStyleTitle">选择风格</h3>
        <el-select aria-label="风格分类" disabled modelValue="all">
          <el-option label="全部分类" value="all" />
        </el-select>
      </div>
      <div class="styleOptions" />
    </section>
    <template #footer>
      <div class="dialogActions">
        <el-button text :disabled="busy" @click="visible = false">取消</el-button>
        <span class="requirements" role="status">{{ requirement }}</span>
        <el-button type="primary" :disabled="!!requirement || busy" :loading="saving" @click="submit">创建项目</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, getCurrentScope, ref } from "vue";
import { ElButton, ElDialog, ElInput, ElOption, ElSelect } from "element-plus";
import { notify } from "./notify";
import type { DramaProject } from "./projects";

const props = defineProps<{
  folder: Pick<DramaProject, "directory" | "directoryLabel">;
  selecting: boolean;
  createProject: (directory: string, name: string) => Promise<void>;
}>();
const emit = defineEmits<{ chooseFolder: []; closed: [] }>();
const scope = getCurrentScope()!;
const visible = ref(true);
const projectName = ref("");
const saving = ref(false);
const busy = computed(() => props.selecting || saving.value);
// ACT: 风格区保留现有框架，暂不参与创建校验和存档。
const requirement = computed(() => projectName.value.trim() ? "" : "请填写项目名称");

async function submit() {
  if (!visible.value || requirement.value || busy.value) return;
  saving.value = true;
  try {
    await props.createProject(props.folder.directory, projectName.value.trim());
    visible.value = false;
  } catch (error) {
    if (scope.active) notify("error", error instanceof Error ? error.message : "无法保存短剧项目");
  } finally { saving.value = false; }
}
</script>

<style lang="scss">
.shortDramaProjectDialog.el-dialog {
  .el-dialog__body {
    color: var(--el-text-color-primary);

    .projectFields {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 244px), 1fr));
      gap: 16px;

      .projectField {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: 8px;
        min-width: 0;
        font-size: 14px;
        font-weight: 500;

        .folderButton {
          display: flex;
          align-items: center;
          gap: 8px;
          min-height: 40px;
          min-width: 0;
          padding-inline: 14px;
          background: var(--el-fill-color-blank);
          border: 1px solid var(--el-border-color);
          border-radius: var(--ui-radius);
          color: var(--el-text-color-regular);
          font: inherit;
          font-weight: 400;
          cursor: pointer;

          svg { width: 18px; flex-shrink: 0; color: var(--el-text-color-secondary); }
          span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; direction: rtl; }
          &:hover:not(:disabled) { border-color: var(--el-border-color-hover); }
          &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
          &:disabled { cursor: wait; opacity: 0.65; }
        }
      }
    }

    .styleSection {
      margin-top: 20px;

      .styleHeader {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 8px;

        h3 { margin: 0; font-size: 16px; font-weight: 600; }
        .el-select { width: 128px; max-width: 100%; }
      }
      .styleOptions { min-height: clamp(80px, calc(var(--appContentHeight, 100dvh) * 0.2), 200px); }
    }
  }

  .dialogActions {
    display: flex;
    align-items: center;
    gap: 8px;

    .requirements {
      flex: 1;
      font-size: 13px;
      color: var(--el-text-color-secondary);
      text-align: end;
      line-height: 1.5;
      overflow-wrap: anywhere;
    }
  }
}
</style>
