<template>
  <section class="remakeHome" aria-labelledby="remakeTitle">
    <h2 id="remakeTitle">视频复刻</h2>
    <div class="projectGrid" :aria-busy="busy">
      <projectLaunchCard :loading="loading" :disabled="busy" @create="open($event, undefined, 'create')" @choose="open" />
      <projectCard v-for="project in projects" :key="project.directory" :project="project" :icon="projectIcon"
        :disabled="busy" :beforeExport="async () => { await readProject(await files.bindDirectory(project.directory)); }"
        @select="open($event, project)" @remove="forget(project)" />
    </div>
    <el-dialog :modelValue="!!draft" title="新建项目" class="remakeProjectDialog" width="840px" alignCenter appendToBody
      :closeOnClickModal="false" :closeOnPressEscape="!pending" :showClose="!pending" @close="draft = undefined">
      <form v-if="draft" id="newRemake" class="projectFields" @submit.prevent="open(draft.trigger, undefined, 'submit')">
        <div class="projectField">
          <label for="remakeName">项目名称</label>
          <el-input id="remakeName" v-model="name" size="large" clearable :disabled="pending" :maxlength="maxProjectNameLength" autofocus />
        </div>
        <div v-if="draft.directory" class="projectField">
          <span id="remakeDirectory">项目文件夹</span>
          <button type="button" class="folderButton" :title="draft.directoryLabel" :disabled="pending"
            aria-labelledby="remakeDirectory remakePath" @click="open(draft.trigger)">
            <studioIcon name="folder" /><span id="remakePath"><bdi>{{ draft.directoryLabel }}</bdi></span>
          </button>
        </div>
      </form>
      <template #footer>
        <div class="dialogActions">
          <el-button text :disabled="pending" @click="draft = undefined">取消</el-button>
          <span role="status">{{ name.trim() ? "" : "请填写项目名称" }}</span>
          <el-button type="primary" nativeType="submit" form="newRemake" :disabled="!name.trim() || !draft || pending">创建项目</el-button>
        </div>
      </template>
    </el-dialog>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref, shallowRef } from "vue";
import { ElButton, ElDialog, ElInput, ElMessage, ElMessageBox } from "element-plus";
import { usePanel, useProjectLaunch } from "@toonflow/panel-scaffold/runtime";
import { createProject, forgetProject, maxProjectNameLength, projectFile, readProject, readProjects, rememberProject, type Project } from "./projects";
import studioIcon from "./studioIcon.vue";
import projectIcon from "./projectIcon.vue";
import projectDetail from "./projectDetail.vue";

const { db, files, openWorkspace, closeWorkspace, components: { projectLaunchCard, projectCard } } = usePanel();
const projects = shallowRef<Project[]>([]);
const loading = ref(true);
const pending = ref(false);
const { draft, selectProject, bindDraft } = useProjectLaunch(projectFile);
const busy = computed(() => loading.value || pending.value || !!draft.value);
const name = ref("");
const lifetime = new AbortController();
onScopeDispose(() => lifetime.abort());

async function run(action: () => Promise<void>) {
  if (pending.value) return;
  pending.value = true;
  try { await action(); }
  catch (error) { ElMessage.error(error instanceof Error ? error.message : "无法操作视频复刻项目"); }
  finally { pending.value = false; }
}

onMounted(async () => {
  await run(async () => { projects.value = await readProjects(db); });
  loading.value = false;
});

function open(trigger: HTMLElement, entry?: Project, action: "select" | "create" | "submit" = "select") {
  return run(async () => {
    if (!draft.value) name.value = "";
    const creating = action === "submit";
    const workspace = creating ? await bindDraft(name.value.trim()) : await selectProject(trigger, entry, action === "create");
    if (!workspace) return;
    const project = creating ? await createProject(workspace, name.value.trim(), lifetime.signal) : await readProject(workspace);
    draft.value = undefined;
    if (!entry || entry.name !== project.name || entry.directoryLabel !== project.directoryLabel) {
      try { projects.value = await rememberProject(db, project); }
      catch (cause) {
        if (!creating) throw cause;
        throw new Error("项目已创建，但未能保存到列表。请通过「打开已有项目」重新选择该项目", { cause });
      }
    }
    openWorkspace({ id: workspace.directory, title: project.name, icon: projectIcon, workspace, component: projectDetail, trigger });
  });
}

function forget(project: Project) {
  return run(async () => {
    const confirmed = await ElMessageBox.confirm(`从列表中移除「${project.name}」并关闭项目？原片和生成文件都会保留。`,
      "移除项目", { confirmButtonText: "移除", cancelButtonText: "取消" }).then(() => true, () => false);
    if (!confirmed) return;
    await closeWorkspace(project.directory);
    projects.value = await forgetProject(db, project.directory);
  });
}
</script>

<style scoped lang="scss">
.remakeHome {
  max-width: 1280px;
  margin-inline: auto;

  h2 { margin: 0 0 20px; font-size: 22px; font-weight: 600; line-height: 1.5; }

  .projectGrid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 220px), 1fr));
    grid-auto-rows: 1fr;
    gap: 20px;
  }
}
</style>

<style lang="scss">
.remakeProjectDialog.el-dialog {
  --dialogInset: clamp(14px, 2vw, 24px);
  display: flex;
  flex-direction: column;
  max-width: calc(100% - 24px);
  max-height: calc(var(--appContentHeight, 100dvh) - 24px);
  overflow: hidden;
  padding: 0;
  > .el-dialog__header {
    position: relative;
    padding: 16px var(--dialogInset);
    border-bottom: 1px solid var(--el-border-color-lighter);
    .el-dialog__title { display: block; font-size: 18px; font-weight: 600; line-height: 1.5; padding-inline-end: 32px; }
    .el-dialog__headerbtn {
      top: 50%; transform: translateY(-50%); right: auto; inset-inline-end: calc(var(--dialogInset) - 6px);
      display: grid; place-items: center; width: 32px; height: 32px; border-radius: var(--ui-radius);
      &:hover { background: var(--el-fill-color-light); }
      &:focus-visible { outline: 2px solid var(--el-color-primary); }
    }
  }
  > .el-dialog__body {
    overflow: auto;
    padding: 16px var(--dialogInset);
    color: var(--el-text-color-primary);
    .projectFields {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 244px), 1fr));
      gap: 16px;
      .projectField {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        min-width: 0;
        gap: 8px;
        font-size: 14px;
        font-weight: 500;
        .folderButton {
          display: flex;
          align-items: center;
          gap: 8px;
          min-height: 40px;
          padding-inline: 14px;
          background: var(--el-fill-color-blank);
          border: 1px solid var(--el-border-color);
          border-radius: var(--ui-radius);
          color: var(--el-text-color-regular);
          font: inherit;
          font-weight: 400;
          cursor: pointer;
          svg { flex: none; font-size: 18px; color: var(--el-text-color-secondary); }
          span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; direction: rtl; }
          &:hover:not(:disabled) { border-color: var(--el-border-color-hover); }
          &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
          &:disabled { cursor: wait; opacity: 0.65; }
        }
      }
    }
  }
  > .el-dialog__footer {
    padding: 14px var(--dialogInset);
    border-top: 1px solid var(--el-border-color-lighter);
    .dialogActions {
      display: flex;
      align-items: center;
      gap: 8px;
      > span { flex: 1; text-align: end; font-size: 13px; line-height: 1.5; color: var(--el-text-color-secondary); }
    }
  }
}
</style>
