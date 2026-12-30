<template>
  <section class="shortDramaStudio" aria-labelledby="studioTitle">
    <header ref="header" class="studioHeader">
      <h2 id="studioTitle">短剧工作室</h2>
      <el-input v-if="projects.length > 4 || query" v-model="query" class="projectSearch" clearable
        aria-label="搜索项目名称或目录" placeholder="搜索项目名称或目录" :disabled="busy">
        <template #prefix><studioIcon name="search" /></template>
        <template #suffix><span class="resultCount" role="status">{{ matches.length }} 个</span></template>
      </el-input>
      <el-button :disabled="busy" @click="showPrompts">提示词设置</el-button>
    </header>
    <div class="projectGrid" :aria-busy="busy">
      <projectLaunchCard :loading="loading" :disabled="busy" @create="openProject($event, undefined, true)" @choose="openProject" />
      <projectCard v-for="project in items" :key="project.directory" :project="project" :icon="projectIcon"
        :disabled="busy" :beforeExport="() => validateExport(project)"
        @select="openProject($event, project)" @remove="removeFromList(project)" />
    </div>
    <el-pagination v-if="matches.length > pageSize" v-model:currentPage="page" size="small" :disabled="busy" :pagerCount="5"
      :pageSize="pageSize" :total="matches.length" layout="prev, pager, next" aria-label="项目分页" />
    <projectDialog v-if="draft" :folder="draft" :selecting="pending" :createProject="createProject"
      @chooseFolder="openProject(draft.trigger)" @closed="draft = undefined" />
    <promptDialog v-if="prompts" :initial="prompts" @closed="prompts = undefined" />
  </section>
</template>

<script setup lang="ts">
import { computed, getCurrentScope, onMounted, ref, shallowRef, watch } from "vue";
import { ElButton, ElInput, ElMessageBox, ElPagination } from "element-plus";
import { useAssetPage } from "./assetLists";
import { notify } from "./notify";
import studioIcon from "./studioIcon.vue";
import { usePanel, useProjectLaunch } from "@toonflow/panel-scaffold/runtime";
import projectDetail from "./projectDetail.vue";
import projectDialog from "./projectDialog.vue";
import projectIcon from "./projectIcon.vue";
import promptDialog from "./promptDialog.vue";
import { createProjectFiles, loadProject, projectFile, readProjects, type DramaProject } from "./projects";
import { readStudio, registerProject, removeProjectEntry, type StudioPrompts } from "./studioData";

const { db, files, openWorkspace, closeWorkspace, components: { projectLaunchCard, projectCard } } = usePanel();
const projects = shallowRef<DramaProject[]>([]);
const header = ref<HTMLElement>();
const query = ref("");
const matches = computed(() => {
  const text = query.value.trim().toLowerCase().replaceAll("\\", "/");
  if (!text) return projects.value;
  return projects.value.filter(project => project.name.toLowerCase().includes(text)
    || project.directoryLabel.toLowerCase().replaceAll("\\", "/").includes(text));
});
// 每页保留首个新建入口，最宽时正好四行五列。
const pageSize = 19;
const { page, items } = useAssetPage(matches, pageSize, () => query.value);
watch(page, () => header.value?.scrollIntoView({ block: "nearest" }), { flush: "post" });
const loading = ref(true);
const pending = ref(false);
const { draft, selectProject, bindDraft } = useProjectLaunch(projectFile);
const prompts = shallowRef<StudioPrompts>();
const busy = computed(() => loading.value || pending.value || !!draft.value || !!prompts.value);
const scope = getCurrentScope()!;

onMounted(async () => {
  try {
    projects.value = readProjects(await db.read());
  } catch (error) {
    if (scope.active) notify("error", error instanceof Error ? error.message : "无法读取短剧项目");
  } finally { loading.value = false; }
});

async function showPrompts() {
  if (busy.value) return;
  pending.value = true;
  try {
    const studio = await readStudio(await db.read());
    if (scope.active) prompts.value = studio.prompts;
  } catch (error) {
    if (scope.active) notify("error", error instanceof Error ? error.message : "无法读取提示词");
  } finally { pending.value = false; }
}

async function openProject(trigger: HTMLElement, entry?: DramaProject, create = false) {
  if (loading.value || pending.value || prompts.value) return;
  pending.value = true;
  try {
    const workspace = await selectProject(trigger, entry, create);
    if (!workspace || !scope.active) return;
    const project = await loadProject(workspace);
    if (!entry || entry.name !== project.name || entry.directoryLabel !== project.directoryLabel) {
      projects.value = await registerProject(db, project);
      if (!entry) {
        query.value = "";
        page.value = 1;
      }
    }
    if (!scope.active) return;
    draft.value = undefined;
    openWorkspace({
      id: workspace.directory,
      title: project.name,
      icon: projectIcon,
      component: projectDetail,
      workspace,
      trigger,
    });
  } catch (error) {
    if (scope.active) notify("error", error instanceof Error ? error.message : "无法打开短剧项目");
  } finally { pending.value = false; }
}

async function validateExport(project: DramaProject) {
  // 宿主打包整个目录，先确认该目录仍是短剧项目。
  await loadProject(await files.bindDirectory(project.directory));
}

async function removeFromList(project: DramaProject) {
  if (busy.value) return;
  pending.value = true;
  try {
    const confirmed = await ElMessageBox.confirm(
      `从短剧工作室移除“${project.name}”？项目文件夹和素材都会保留，之后可通过「打开已有项目」重新选择。`,
      "移除项目", { confirmButtonText: "移除", cancelButtonText: "取消" },
    ).then(() => true, () => false);
    if (!confirmed || !scope.active) return;
    projects.value = await removeProjectEntry(db, project.directory);
    if (scope.active) await closeWorkspace(project.directory);
  } catch (error) {
    if (scope.active) notify("error", error instanceof Error ? error.message : "无法移除短剧项目");
  } finally { pending.value = false; }
}

async function createProject(name: string) {
  const trigger = draft.value?.trigger;
  const workspace = await bindDraft(name);
  const created = await createProjectFiles(workspace, name);
  try {
    projects.value = await registerProject(db, created);
    query.value = "";
    page.value = 1;
  } catch (cause) {
    throw new Error("项目文件已创建，但未能保存到列表。请通过「打开已有项目」重新选择该项目", { cause });
  }
  if (scope.active) openWorkspace({ id: workspace.directory, title: created.name, icon: projectIcon, component: projectDetail, workspace, trigger });
}
</script>

<style lang="scss" scoped>
.shortDramaStudio {
  max-width: 1280px;
  margin-inline: auto;
  container-type: inline-size;

  .studioHeader {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 20px;

    h2 { margin: 0; font-size: 22px; font-weight: 600; line-height: 1.5; }
    .projectSearch {
      width: min(300px, 48%);
      margin-inline-start: auto;
      .resultCount { margin-inline-start: 6px; color: var(--el-text-color-secondary); font-size: 12px; }
      @container (max-width: 520px) { order: 1; width: 100%; }
    }
  }

  .projectGrid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 220px), 1fr));
    grid-auto-rows: 1fr;
    gap: 20px;
  }

  .el-pagination { margin-top: 16px; justify-content: safe center; overflow-x: auto; }
}
</style>
