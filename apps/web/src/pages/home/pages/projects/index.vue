<template>
  <section class="projectList" aria-labelledby="projectListTitle">
    <h2 id="projectListTitle" class="projectListTitle">项目</h2>
    <div v-if="exportingDirectory" class="exportProgress" role="status">
      <span>{{ translate("正在导出项目") }}{{ exportPercent > 0 ? ` ${exportPercent}%` : "" }}</span>
      <el-progress v-if="exportPercent > 0" :percentage="exportPercent" :stroke-width="4" :show-text="false" />
      <el-button size="small" @click="cancelExport">{{ translate("取消") }}</el-button>
    </div>
    <div class="projectItems">
      <projectLaunchCard :disabled="disabled" :loading="loading" @create="emit('create')" />
      <projectCard v-for="project in sortedProjects" :key="project.directory" :project="project" :disabled="disabled" :actionsLoading="exportingDirectory === project.directory" @select="emit('open', project)">
        <template #actions>
          <el-dropdown-item :icon="IconEdit" :disabled="disabled || exportingDirectory === project.directory" @click="renameProject(project)">重命名</el-dropdown-item>
          <el-dropdown-item :icon="IconFileZip" :disabled="disabled || !!exportingDirectory" @click="exportProject(project)">打包导出 ZIP</el-dropdown-item>
          <el-dropdown-item class="removeAction" :icon="IconTrash" divided :disabled="disabled || exportingDirectory === project.directory" title="从列表移除，不删除文件" @click="workspaceStore.removeProject(project.directory)">移除项目</el-dropdown-item>
        </template>
      </projectCard>
    </div>
  </section>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import axios from "axios";
import { computed, onUnmounted, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconEdit, IconFileZip, IconTrash } from "@tabler/icons-vue";
import { useWorkspaceStore, type Project } from "@/stores/workspace";
import { useTaskCenterStore } from "@/stores/taskCenter";
import { saveProjectZip } from "@/lib/workspaceFiles";
import projectCard from "./projectCard.vue";
import projectLaunchCard from "./projectLaunchCard.vue";

const props = defineProps<{ disabled: boolean; loading: boolean }>();
const emit = defineEmits<{ create: []; open: [project: Project] }>();
const workspaceStore = useWorkspaceStore();
const taskCenter = useTaskCenterStore();
const pageLifetime = new AbortController();
let exportLifetime = new AbortController();
const exportingDirectory = ref("");
const exportPercent = ref(0);
const sortedProjects = computed(() => [...workspaceStore.projectList].sort((left, right) => right.lastOpenedAt - left.lastOpenedAt));

onUnmounted(() => { pageLifetime.abort(); exportLifetime.abort(); });

async function exportProject(project: Project) {
  if (props.disabled || exportingDirectory.value) return;
  const directory = project.directory;
  exportingDirectory.value = directory;
  exportPercent.value = 0;
  exportLifetime = new AbortController();
  const taskId = `export:zip:${Date.now()}`;
  taskCenter.start({ id: taskId, kind: "export", title: `打包导出：${project.name}` });
  try {
    let lastPercent = 0;
    const saved = await saveProjectZip(project, exportLifetime.signal, (loaded, total) => {
      exportPercent.value = total > 0 ? Math.min(99, Math.round(loaded / total * 100)) : 0;
      if (exportPercent.value !== lastPercent) {
        lastPercent = exportPercent.value;
        taskCenter.update(taskId, { detail: `已导出 ${lastPercent}%` });
      }
    });
    if (saved === false) {
      taskCenter.remove(taskId);
      return;
    }
    taskCenter.finish(taskId, "done", { detail: "项目 ZIP 已保存" });
  } catch (error) {
    if (exportLifetime.signal.aborted) {
      taskCenter.finish(taskId, "failed", { error: "已取消导出" });
      return;
    }
    let message = error instanceof Error ? error.message : translate("导出项目失败，请重试");
    if (axios.isAxiosError(error)) {
      const data = error.response?.data instanceof Blob
        ? await error.response.data.text().then(JSON.parse).catch(() => null) : error.response?.data;
      if (typeof data?.message === "string") message = data.message;
    }
    taskCenter.finish(taskId, "failed", { error: message });
    ElMessage.error(message);
  } finally {
    exportingDirectory.value = "";
    exportPercent.value = 0;
  }
}

function cancelExport() {
  exportLifetime.abort();
  ElMessage.info(translate("已取消导出，未产生半成品"));
}

async function renameProject(project: Project) {
  const result = await ElMessageBox.prompt("请输入项目名称", "重命名项目", {
    inputValue: project.name, confirmButtonText: "保存", cancelButtonText: "取消",
    inputValidator: value => !!value?.trim() || "项目名称不能为空",
  }).catch(() => null);
  if (result) workspaceStore.renameProject(project.directory, result.value);
}
</script>

<style lang="scss" scoped>
.projectList {
  max-width: 1280px;
  margin: 0 auto;

  .projectListTitle {
    margin: 0 0 20px;
    font-size: 22px;
    font-weight: 600;
    line-height: 1.5;
  }

  .exportProgress {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 16px;
    padding: 8px 12px;
    border: 1px solid var(--el-border-color-light);
    border-radius: 8px;
    font-size: 12px;
    color: var(--el-text-color-regular);

    .el-progress { flex: 1; }
  }

  .projectItems {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 220px), 1fr));
    grid-auto-rows: 1fr;
    gap: 20px;
  }
}
</style>
