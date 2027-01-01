<template>
  <el-dialog v-model="dialogVisible" title="选择项目" width="min(560px, 92vw)" appendToBody :closeOnClickModal="!editing" :closeOnPressEscape="!editing" :showClose="!editing" @close="finishSelection?.(null)">
    <div class="projectPicker">
      <div v-if="!existingOnly" class="pickerHeader">
        <el-button type="primary" :icon="IconFolderPlus" :disabled="loading || editing" @click="createEntry">新建项目</el-button>
      </div>
      <el-alert v-if="loadError" :title="loadError" type="error" :closable="false" />
      <el-table v-loading="loading" :data="projects" height="300"
        :emptyText="loading || loadError ? ' ' : existingOnly ? '暂无可选项目' : '还没有项目，点击上方的「新建项目」即可开始'">
        <el-table-column label="项目名称" minWidth="160">
          <template #default="{ row }">
            <el-button class="entryName" link :icon="IconFolder" :title="row.name" :disabled="loading || editing" @click="select(row as WorkspaceProject)">{{ row.name }}</el-button>
            <div v-if="publicWeb && dialogVisible" class="projectBadges" :inert="loading || editing">
              <span v-if="scenes.has(row.id)" class="sceneBadge">白模场景</span>
              <tenantOutlet :key="row.id" point="project.badge" :context="{ projectId: row.id }" />
            </div>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="140" align="right">
          <template #default="{ row }">
            <el-button link :disabled="loading || editing" :aria-label="`重命名 ${row.name}`" @click="renameEntry(row as WorkspaceProject)">重命名</el-button>
            <el-button link type="danger" :disabled="loading || editing" :aria-label="`${translate('删除')} ${row.name}`" @click="removeEntry(row as WorkspaceProject)">{{ translate("删除") }}</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import axios from "axios";
import { t, translate } from "@toonflow/i18n/vue";
import { computed, onBeforeUnmount, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconFolder, IconFolderPlus } from "@tabler/icons-vue";
import tenantOutlet from "@/pages/multiTenant/tenantOutlet.vue";
import { publicWeb } from "@/stores/multiTenant";
import { createProject, listProjects, promptProjectName, removeProject, type WorkspaceProject } from "@/lib/workspaceProjects";
import { useWorkspaceStore } from "@/stores/workspace";
import { usePanelTabs } from "@/stores/panelWorkspaces";

// 多租户下没有“选文件夹”：项目登记在服务端，这里只列出本人名下的项目供选择、新建和改名。
const workspaceStore = useWorkspaceStore();
const { closeWorkspaceTab } = usePanelTabs();
defineProps<{ existingOnly?: boolean }>();
const scenes = computed(() => new Set(workspaceStore.recentScenes.map(item => item.directory)));
const dialogVisible = ref(false);
const loading = ref(false);
const editing = ref(false);
const projects = ref<WorkspaceProject[]>([]);
const loadError = ref("");
let finishSelection: ((project: WorkspaceProject | null) => void) | undefined;
let requestCreation: (() => void) | undefined;
onBeforeUnmount(() => finishSelection?.(null));
defineExpose({ choose });

function choose(onCreate?: () => void) {
  finishSelection?.(null);
  requestCreation = onCreate;
  dialogVisible.value = true;
  void load();
  return new Promise<WorkspaceProject | null>(resolve => {
    finishSelection = project => {
      finishSelection = undefined;
      requestCreation = undefined;
      resolve(project);
    };
  });
}

function select(project: WorkspaceProject) {
  finishSelection?.(project);
  dialogVisible.value = false;
}

function failure(error: unknown, fallback: string) {
  return axios.isAxiosError<{ message?: string }>(error) ? error.response?.data?.message || fallback : error instanceof Error ? error.message : fallback;
}

async function load() {
  if (loading.value) return;
  loading.value = true;
  loadError.value = "";
  try { projects.value = await listProjects(); }
  catch (error) {
    projects.value = [];
    loadError.value = failure(error, translate("读取项目失败，请重试"));
  }
  finally { loading.value = false; }
}

async function createEntry() {
  if (loading.value || editing.value) return;
  if (requestCreation) {
    // 工作室先填写名称，确认后才登记项目。
    requestCreation();
    finishSelection?.(null);
    dialogVisible.value = false;
    return;
  }
  editing.value = true;
  try {
    // 新建不选文件夹也不问名称：服务端在本人目录下建“未命名项目”（被占用时自动加编号），之后再改名。新建后直接选中它。
    select(await createProject(translate("未命名项目")));
  } catch (error) {
    if (error !== "cancel" && error !== "close") ElMessage.error(failure(error, translate("操作失败，请重试")));
  } finally { editing.value = false; }
}

async function removeEntry(project: WorkspaceProject) {
  if (loading.value || editing.value) return;
  editing.value = true;
  try {
    await ElMessageBox.confirm(t`确定删除项目“${project.name}”？删除后它会从你的项目里消失，需要找回请联系管理员。`, translate("删除"), {
      type: "warning", confirmButtonText: translate("删除"), cancelButtonText: translate("取消"),
    });
    if (!await closeWorkspaceTab("trumanMap", project.id)) return;
    await removeProject(project.id);
    // 本人的最近项目列表里同步去掉，避免点进一个已经打不开的项目。
    workspaceStore.removeProject(project.id);
    workspaceStore.removeScene(project.id);
    await load();
  } catch (error) {
    if (error !== "cancel" && error !== "close") ElMessage.error(failure(error, translate("操作失败，请重试")));
  } finally { editing.value = false; }
}

async function renameEntry(project: WorkspaceProject) {
  if (loading.value || editing.value) return;
  editing.value = true;
  try {
    const name = await promptProjectName(translate("重命名"), translate("保存"), project.name);
    if (name === project.name) return;
    // 服务端改名连文件夹一起改，最近项目列表里的显示名也同步；失败时已经提示过原因。
    if (!await workspaceStore.renameProject(project.id, name)) return;
    await load();
  } catch (error) {
    if (error !== "cancel" && error !== "close") ElMessage.error(failure(error, translate("操作失败，请重试")));
  } finally { editing.value = false; }
}
</script>

<style lang="scss" scoped>
.projectPicker {
  display: flex;
  flex-direction: column;
  gap: 12px;

  .pickerHeader {
    display: flex;
    justify-content: flex-end;
  }

  :deep(.el-table__empty-text) {
    width: 100%;
    padding: 0 12px;
    line-height: 1.6;
  }

  .projectBadges {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
    align-items: center;
    &:empty { display: none; }
    .sceneBadge { color: var(--el-text-color-secondary); font-size: 12px; }
  }
  .entryName {
    max-width: 100%;
    color: var(--el-text-color-regular);
    :deep(.el-icon) { font-size: 18px; color: var(--el-text-color-secondary); }
    :deep(> span) { overflow: hidden; text-overflow: ellipsis; }
  }
}
</style>
