<template>
  <el-card class="projectCard" :class="{ folderCard: folder }" shadow="never" :bodyStyle="{ padding: '0', height: '100%' }">
    <button ref="entry" class="projectEntry" type="button" :disabled="disabled" :title="publicWeb ? project.name : project.directory" :aria-label="`${translate(actionLabel)} ${project.name}`" @click="selectProject">
      <span v-if="icon" class="projectIcon" aria-hidden="true"><component :is="icon" /></span>
      <projectCover v-else :directory="project.directory" :stacked="folder" />
      <span class="projectInfo">
        <span class="projectName" :title="project.name">{{ project.name }}</span>
        <span v-if="'directoryLabel' in project" class="projectFolder" :title="project.directoryLabel"><bdi>{{ project.directoryLabel }}</bdi></span>
        <span v-else-if="folder && openedAt" class="projectTime" :title="dateFormats.full.format(openedAt)">
          {{ dateFormats.date.format(openedAt) }}
          <span>{{ dateFormats.time.format(openedAt) }}</span>
        </span>
        <span v-else-if="openedAt" class="projectTime">最近打开 {{ dateFormats.full.format(openedAt) }}</span>
      </span>
    </button>
    <div v-if="!panelActions && projectId" class="projectBadges" :inert="disabled">
      <tenantOutlet point="project.badge" :context="{ projectId }" />
    </div>
    <el-dropdown v-if="manageable || panelActions || $slots.actions" class="projectActions" :class="{ actionsVisible: menuVisible || exporting }" trigger="click" placement="bottom-end" :persistent="!folder" :showArrow="false" :disabled="disabled" @visibleChange="menuVisible = $event">
      <el-button class="projectMenuButton" text :icon="IconDots" :loading="exporting" :disabled="disabled" aria-label="更多操作" title="更多操作" />
      <template #dropdown>
        <el-dropdown-menu class="projectActionMenu" :aria-label="project.name">
          <el-dropdown-item :icon="IconFolderOpen" :disabled="disabled" @click="selectProject">打开</el-dropdown-item>
          <template v-if="manageable || panelActions">
            <el-dropdown-item v-if="manageable" :icon="IconPencil" :disabled="disabled || exporting" @click="renameProject">重命名</el-dropdown-item>
            <el-dropdown-item :icon="IconFileZip" :disabled="disabled || !!exportingDirectory" @click="exportProject">{{ publicWeb && !panelActions ? "导出画布和项目文件 ZIP" : "打包导出 ZIP" }}</el-dropdown-item>
            <el-dropdown-item v-if="canRevealWorkspaceFiles" :icon="IconFolderSearch" :disabled="disabled" @click="revealProject">{{ panelActions ? "打开文件夹" : "打开项目位置" }}</el-dropdown-item>
            <el-dropdown-item class="removeAction" :icon="publicWeb ? IconX : IconTrash" divided :disabled="disabled || exporting" title="从列表移除，不删除文件" @click="removeFromList">移除项目</el-dropdown-item>
            <el-dropdown-item v-if="manageable && publicWeb" class="removeAction" :icon="IconTrash" :disabled="disabled || exporting" title="移入回收站，管理员可以恢复" @click="deleteProject">删除项目</el-dropdown-item>
          </template>
          <slot v-else name="actions" />
        </el-dropdown-menu>
      </template>
    </el-dropdown>
  </el-card>
</template>

<script lang="ts">
import { computed, ref } from "vue";
import { locale } from "@toonflow/i18n/vue";

// ACT: 同一时间只导出一个项目，导出状态在所有项目卡片间共享。
const exportingDirectory = ref("");
// 整个列表共用格式器，避免每张卡片在悬停和菜单开关时重复初始化。
const dateFormats = computed(() => ({
  date: new Intl.DateTimeFormat(locale.value),
  time: new Intl.DateTimeFormat(locale.value, { hour: "2-digit", minute: "2-digit", hour12: false }),
  full: new Intl.DateTimeFormat(locale.value, { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", hour12: false }),
}));
</script>

<script setup lang="ts">
import { onUnmounted, type Component } from "vue";
import axios from "axios";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconDots, IconPencil, IconFileZip, IconFolderOpen, IconFolderSearch, IconTrash, IconX } from "@tabler/icons-vue";
import { t, translate } from "@toonflow/i18n/vue";
import type { PanelProjectCardProps } from "@toonflow/panel-scaffold/runtime";
import { useWorkspaceStore, type Project } from "@/stores/workspace";
import { usePanelTabs } from "@/stores/panelWorkspaces";
import useWorkspaceFiles, { canRevealWorkspaceFiles, removeProject } from "@/lib/workspaceFiles";
import saveFile from "@/lib/saveFile";
import { publicWeb } from "@/stores/multiTenant";
import tenantOutlet from "@/pages/multiTenant/tenantOutlet.vue";
import projectCover from "./projectCover.vue";

const props = withDefaults(defineProps<{
  project: Project | PanelProjectCardProps["project"];
  icon?: Component;
  folder?: boolean;
  panelActions?: boolean;
  beforeExport?: () => Promise<void>;
  disabled?: boolean;
  actionLabel?: string;
  // 普通项目由宿主管理，面板项目由插件管理列表，其他入口可用 actions 插槽。
  manageable?: boolean;
}>(), { actionLabel: "打开项目" });
const emit = defineEmits<{ select: [trigger: HTMLElement]; remove: [] }>();
const entry = ref<HTMLButtonElement>();
const openedAt = computed(() => {
  if (!("lastOpenedAt" in props.project)) return;
  const date = new Date(props.project.lastOpenedAt);
  if (Number.isFinite(date.getTime())) return date;
});
const workspaceStore = useWorkspaceStore();
const { closeWorkspaceTab } = usePanelTabs();
// 多租户的 directory 以项目 UUID 代替路径。本机目录和旧列表中的路径不传给扩展。
const projectId = computed(() => publicWeb.value && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(props.project.directory)
  ? props.project.directory : "");
const cardLifetime = new AbortController();
const menuVisible = ref(false);
const exporting = computed(() => exportingDirectory.value === props.project.directory);

onUnmounted(() => cardLifetime.abort());

function selectProject() {
  if (!props.disabled && entry.value) emit("select", entry.value);
}

async function exportProject() {
  if (props.disabled || exportingDirectory.value) return;
  const directory = props.project.directory;
  exportingDirectory.value = directory;
  try {
    if (props.beforeExport) await props.beforeExport();
    if (cardLifetime.signal.aborted || directory !== props.project.directory) return;
    let name = props.project.name.replace(/[<>:"/\\|?*\x00-\x1f\x7f-\x9f]/g, "_").slice(0, 120).replace(/[. ]+$/, "");
    if (!name || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) name = "Toonflow";
    const files = useWorkspaceFiles(directory);
    await saveFile(() => files.exportZip(cardLifetime.signal), `${name}.zip`);
  } catch (error) {
    if (cardLifetime.signal.aborted) return;
    let message = error instanceof Error ? error.message : translate("导出项目失败，请重试");
    if (axios.isAxiosError(error)) {
      const data = error.response?.data instanceof Blob
        ? await error.response.data.text().then(JSON.parse).catch(() => null) : error.response?.data;
      if (typeof data?.message === "string") message = data.message;
    }
    ElMessage.error(message);
  } finally { exportingDirectory.value = ""; }
}

async function renameProject() {
  const result = await ElMessageBox.prompt("请输入项目名称", "重命名项目", {
    inputValue: props.project.name, confirmButtonText: "保存", cancelButtonText: "取消",
    inputValidator: value => !!value?.trim() || "项目名称不能为空",
  }).catch(() => null);
  if (result) workspaceStore.renameProject(props.project.directory, result.value);
}

// 移除只是从最近列表里拿掉，不删文件、不腾空间。多租户下没有文件夹可以重新选，先说清楚怎么找回。
async function removeFromList() {
  if (props.disabled || exporting.value) return;
  if (props.panelActions) return emit("remove");
  const { directory, name } = props.project;
  if (publicWeb.value && !await ElMessageBox.confirm(t`只把项目“${name}”从列表中移除，不会删除项目文件，也不会腾出空间。之后可以在“项目”页点“打开已有项目”找回；要腾出空间请用“删除项目”。`, translate("移除项目"), {
    confirmButtonText: translate("移除"), cancelButtonText: translate("取消"),
  }).then(() => true, () => false)) return;
  workspaceStore.removeRecentProject(directory);
}

// 多租户下删除是移入回收站，与后台同一套：项目从本人列表里消失、不再计入空间，文件保留，管理员可以恢复或彻底删除。
async function deleteProject() {
  const { directory, name } = props.project;
  if (!await ElMessageBox.confirm(t`确定删除项目“${name}”？删除后它会从你的项目里消失，需要找回请联系管理员。`, translate("删除项目"), {
    type: "warning", confirmButtonText: translate("删除"), cancelButtonText: translate("取消"),
  }).then(() => true, () => false)) return;
  if (!await closeWorkspaceTab("trumanMap", directory)) return;
  try { await removeProject(directory); }
  catch (error) {
    ElMessage.error(axios.isAxiosError<{ message?: string }>(error) && error.response?.data?.message || translate("删除失败，请重试"));
    return;
  }
  // 最近项目、白模预演的场景列表和已打开的标签里同步去掉，避免点进一个已经打不开的项目。
  workspaceStore.removeProject(directory);
  workspaceStore.removeScene(directory);
}

async function revealProject() {
  try {
    await useWorkspaceFiles(props.project.directory).reveal("", props.panelActions);
  } catch (error) {
    ElMessage.error(axios.isAxiosError<{ message?: string }>(error) && error.response?.data?.message || (error as Error).message);
  }
}
</script>

<style lang="scss" scoped>
.projectCard {
  position: relative;
  border-radius: calc(var(--ui-radius) * 2.5);
  border-color: var(--el-border-color-lighter);
  background: color-mix(in srgb, var(--el-bg-color-overlay) 70%, transparent);
  box-shadow: var(--el-box-shadow-lighter);

  .projectEntry {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-height: var(--projectCardMinHeight, 240px);
    padding: 0;
    border: 0;
    border-radius: calc(var(--ui-radius) * 2.5);
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: start;
    cursor: pointer;

    &:focus-visible {
      outline: none;

      .projectName { text-decoration: underline 2px; text-underline-offset: 2px; }
    }
    &:disabled { cursor: wait; opacity: 0.6; }

    .projectIcon {
      display: grid;
      flex: 1;
      place-items: center;
      width: 100%;
      font-size: 36px;
      color: var(--el-text-color-secondary);
    }

    .projectInfo {
      display: flex;
      flex-direction: column;
      gap: 6px;
      width: 100%;
      min-width: 0;
      margin-top: auto;
      padding: 12px 16px;
      border-top: 1px solid var(--el-border-color-lighter);
      background: transparent;

      .projectName {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 14px;
        font-weight: 600;
        line-height: 1.5;
      }

      .projectTime, .projectFolder { font-size: 12px; line-height: 1.6; color: var(--el-text-color-secondary); }
      .projectFolder { direction: rtl; text-align: match-parent; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    }
  }

  .projectBadges {
    position: absolute;
    top: 12px;
    left: 12px;
    max-width: calc(100% - 68px);
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px;
    overflow-wrap: anywhere;
    &:empty { display: none; }
  }
  .projectActions {
    position: absolute;
    top: 12px;
    right: 12px;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.2s;

    .projectMenuButton {
      width: 32px;
      height: 32px;
      margin: 0;
      padding: 0;
      border-radius: var(--ui-radius);
      background: var(--el-bg-color-overlay);
      color: var(--el-text-color-regular);

      &:hover:not(:disabled), &[aria-expanded="true"] {
        background: var(--el-fill-color);
        color: var(--el-text-color-primary);
      }

      &:focus-visible { outline: 1px solid var(--el-text-color-primary); outline-offset: -2px; }
    }
  }

  &:hover .projectActions, &:focus-within .projectActions, .projectActions.actionsVisible { opacity: 1; pointer-events: auto; }

  @media (hover: none), (any-pointer: coarse) {
    .projectActions { opacity: 1; pointer-events: auto; }
  }

  @media (prefers-reduced-motion: reduce) {
    .projectActions { transition: none; }
  }

  &.folderCard {
    container-type: inline-size;
    overflow: visible;
    border: 0;
    background: transparent;
    box-shadow: none;
    --folderButton: 32px;
    --folderInset: calc(4cqw + 14px);

    @supports not (width: 1cqw) { --folderInset: 18px; }
    @media (any-pointer: coarse) { --folderButton: 44px; }

    @media (hover: hover) and (pointer: fine) {
      &:hover .projectEntry:enabled {
        --spread: 1;
        --folderBorder: var(--el-color-primary-light-5);
      }
    }

    .projectEntry {
      position: relative;
      align-items: center;
      min-height: max(var(--projectCardMinHeight, 200px), 90cqw);
      color: var(--el-text-color-primary);

      &:focus-visible { --spread: 1; }

      .projectInfo {
        position: absolute;
        inset-inline: var(--folderInset) calc(var(--folderInset) + var(--folderButton) + 8px);
        bottom: var(--folderInset);
        width: auto;
        padding: 0;
        border: 0;

        .projectTime {
          overflow: hidden;
          white-space: nowrap;
          text-overflow: ellipsis;
          font-variant-numeric: tabular-nums;

          span {
            margin-inline-start: 0.4em;
            @container (width < 212px) { display: none; }
          }
        }

        @container (width < 156px) {
          inset-inline-end: var(--folderInset);
          .projectTime { margin-inline-end: calc(var(--folderButton) + 4px); }
          .projectName { margin-bottom: 24px; }
        }
      }
    }

    .projectActions {
      inset: auto;
      inset-inline-end: var(--folderInset);
      bottom: var(--folderInset);
      opacity: 1;
      pointer-events: auto;

      .projectMenuButton {
        width: var(--folderButton);
        height: var(--folderButton);
        background: var(--el-fill-color-light);
        font-size: 16px;

        &:hover:not(:disabled), &[aria-expanded="true"] {
          color: var(--el-color-primary);
          background: var(--el-color-primary-light-9);
        }
      }
    }
  }
}

.projectActionMenu {
  min-width: 170px;

  :deep(.removeAction:not(.is-disabled)) {
    color: var(--el-color-danger);
  }
}
</style>
