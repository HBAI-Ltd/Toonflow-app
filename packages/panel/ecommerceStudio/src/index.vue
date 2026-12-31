<template>
  <section class="ecommerceStudio" aria-labelledby="ecommerceStudioTitle">
    <h2 id="ecommerceStudioTitle">电商工作室</h2>
    <div class="projectGrid" :aria-busy="busy">
      <projectLaunchCard :loading="loading" :disabled="busy" @create="openProject($event, undefined, true)" @choose="openProject" />
      <projectCard v-for="project in projects" :key="project.directory" :project="project" :icon="projectIcon"
        :disabled="busy" :beforeExport="() => validateExport(project)"
        @select="openProject($event, project)" @remove="removeFromList(project)" />
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, getCurrentScope, onMounted, ref, shallowRef } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { usePanel, useProjectLaunch } from "@toonflow/panel-scaffold/runtime";
import projectDetail from "./projectDetail.vue";
import projectIcon from "./projectIcon.vue";
import { createProjectFile, loadProject, projectFile, readProjects, type CommerceProject } from "./projects";

const { db, files, openWorkspace, closeWorkspace, components: { projectLaunchCard, projectCard } } = usePanel();
const projects = shallowRef<CommerceProject[]>([]);
const loading = ref(true);
const pending = ref(false);
const { draft, selectProject, bindDraft } = useProjectLaunch(projectFile);
const busy = computed(() => loading.value || pending.value);
const scope = getCurrentScope()!;

onMounted(async () => {
  try {
    projects.value = readProjects(await db.read());
  } catch (error) {
    if (scope.active) ElMessage.error(error instanceof Error ? error.message : "无法读取电商项目");
  } finally { loading.value = false; }
});

// 只更新当前面板的列表。每次基于最新快照保存，保留其他字段。
async function updateList(directory: string, entry?: CommerceProject) {
  const data = await db.read();
  const next = readProjects(data).filter(item => item.directory !== directory && item.directory !== entry?.directory);
  if (entry) next.unshift(entry);
  await db.write({ ...data, projects: next });
  projects.value = next;
}

async function openProject(trigger: HTMLElement, entry?: CommerceProject, create = false) {
  if (busy.value) return;
  pending.value = true;
  try {
    const existing = await selectProject(trigger, entry, create);
    const folder = draft.value;
    if (!scope.active) return;
    const workspace = folder ? await bindDraft() : existing;
    if (!workspace || !scope.active) return;
    const project = folder ? await createProjectFile(workspace) : await loadProject(workspace);
    if (!entry || entry.name !== project.name || entry.directoryLabel !== project.directoryLabel || entry.directory !== project.directory) {
      try {
        await updateList(entry?.directory ?? workspace.directory, project);
      } catch (cause) {
        if (!folder) throw cause;
        throw new Error("电商项目已创建，但未能保存到列表。请通过「打开已有项目」重新选择该项目", { cause });
      }
    }
    if (!scope.active) return;
    openWorkspace({ id: workspace.directory, title: project.name, icon: projectIcon, component: projectDetail, workspace, trigger });
  } catch (error) {
    if (scope.active && error !== "cancel" && error !== "close") ElMessage.error(error instanceof Error ? error.message : "无法打开电商项目");
  } finally { draft.value = undefined; pending.value = false; }
}

async function validateExport(project: CommerceProject) {
  await loadProject(await files.bindDirectory(project.directory));
}

async function removeFromList(project: CommerceProject) {
  if (busy.value) return;
  pending.value = true;
  try {
    const confirmed = await ElMessageBox.confirm(
      `从电商工作室移除“${project.name}”？项目文件夹和素材都会保留，之后可通过「打开已有项目」重新选择。`,
      "移除项目", { confirmButtonText: "移除", cancelButtonText: "取消" },
    ).then(() => true, () => false);
    if (!confirmed || !scope.active) return;
    await updateList(project.directory);
    if (scope.active) await closeWorkspace(project.directory);
  } catch (error) {
    if (scope.active) ElMessage.error(error instanceof Error ? error.message : "无法移除电商项目");
  } finally { pending.value = false; }
}
</script>

<style lang="scss" scoped>
.ecommerceStudio {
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
