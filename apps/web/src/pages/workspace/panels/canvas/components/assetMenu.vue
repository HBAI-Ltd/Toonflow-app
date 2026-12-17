<template>
  <el-dropdown ref="menu" trigger="contextmenu" virtualTriggering :virtualRef="menuAnchor" placement="bottom-start" :showArrow="false" :hideOnClick="false" popperClass="assetActionMenu" @command="handleCommand" @visibleChange="(opened: boolean) => { if (!opened) moveVisible = false; }">
    <template #dropdown>
      <assetMenuItems v-if="activeEntry" :canInsert="!!insert && activeEntry.type === 'file'" :isFile="activeEntry.type === 'file'" :busy="busy" :remote="activeEntry.remote">
        <template #move>
          <el-popover v-model:visible="moveVisible" trigger="hover" placement="right-start" :width="220" :offset="0" :showArrow="false" :showAfter="0" :hideAfter="150" appendTo=".assetActionMenu">
            <template #reference>
              <span class="moveTrigger"><span class="moveLabel">移动到</span><icon-chevron-right :size="14" /></span>
            </template>
            <div class="moveDestinations" role="menu" aria-label="移动到目录" @click.stop @keydown.stop>
              <el-button text :icon="IconFolderPlus" :disabled="busy" role="menuitem" @click="createMoveFolder">新建文件夹</el-button>
              <el-scrollbar maxHeight="260px">
                <el-button v-for="item in moveFolders" :key="item.path" text :icon="IconFolder" :disabled="busy || destinationDisabled(item.path)" role="menuitem" :title="item.label" @click="moveTo(item.path)">{{ item.label }}</el-button>
              </el-scrollbar>
            </div>
          </el-popover>
        </template>
      </assetMenuItems>
    </template>
  </el-dropdown>

  <el-dialog v-model="markVisible" title="标签与评级" width="400px" alignCenter appendToBody destroyOnClose :closeOnClickModal="false">
    <el-form class="markForm" labelPosition="top" @submit.prevent="saveMark">
      <el-form-item label="评级">
        <el-rate v-model="markRating" clearable aria-label="评级" :disabled="busy" />
      </el-form-item>
      <el-form-item label="颜色">
        <div class="colorPicker" role="radiogroup" aria-label="颜色">
          <button v-for="(color, name) in assetColors" :key="name" class="colorOption" :class="{ active: markColor === name }" type="button" role="radio" :aria-checked="markColor === name" :aria-label="translate(color.label)" :title="translate(color.label)" :style="{ background: color.value }" :disabled="busy" @click="markColor = markColor === name ? null : name" />
        </div>
      </el-form-item>
      <el-form-item class="tagItem" label="标签">
        <el-select v-model="markTags" multiple filterable allowCreate defaultFirstOption :reserveKeyword="false" aria-label="标签" placeholder="输入标签后回车" :disabled="busy">
          <el-option v-for="tag in allTags" :key="tag" :label="tag" :value="tag" />
        </el-select>
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button :disabled="busy" @click="markVisible = false">取消</el-button>
      <el-button type="primary" :loading="busy" @click="saveMark">保存</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { translate } from "@toonflow/i18n/vue";
import { computed, nextTick, ref, shallowRef } from "vue";
import axios from "axios";
import saveFile from "@/lib/saveFile";
import { ElMessage, ElMessageBox, type DropdownInstance } from "element-plus";
import { IconChevronRight, IconFolder, IconFolderPlus } from "@tabler/icons-vue";
import { assetColors, type AssetColor, type AssetMark } from "@toonflow/contracts/assetMarks";
import assetMenuItems from "./assetMenuItems.vue";

type AssetEntry = AssetMark & { name: string; path: string; type: "file" | "directory"; children?: AssetEntry[]; remote?: boolean };
// insert：拖放到画布的替代入口，供触屏等无法原生拖放的场景把素材放到视口中心。
const props = defineProps<{ entries: AssetEntry[]; insert?: (path: string) => Promise<void> }>();
const emit = defineEmits<{ changed: [path?: string, target?: string] }>();
const menu = ref<DropdownInstance>();
const menuAnchor = shallowRef({ getBoundingClientRect: () => new DOMRect() });
const activeEntry = shallowRef<AssetEntry>();
const moveVisible = ref(false);
const busy = ref(false);
const parentPath = computed(() => activeEntry.value?.path.split("/").slice(0, -1).join("/") || ".");
const moveFolders = computed(() => {
  function flatten(items: AssetEntry[]): { label: string; path: string }[] {
    return items.filter(item => item.type === "directory").flatMap(item => [
      { label: item.path, path: item.path },
      ...flatten(item.children ?? []),
    ]);
  }
  return [{ label: translate("素材库根目录"), path: "." }, ...flatten(props.entries)];
});

// 本地素材与远端文件夹之间不支持移动，只允许在同一侧内选择目标。
function remoteRoot(path: string) {
  return props.entries.find(item => item.remote && (path === item.path || path.startsWith(item.path + "/")))?.path;
}

function destinationDisabled(path: string) {
  const entry = activeEntry.value;
  return path === parentPath.value || remoteRoot(path) !== remoteRoot(entry?.path ?? ".")
    || (entry?.type === "directory" && (path === entry.path || path.startsWith(entry.path + "/")));
}

async function openMenu(event: MouseEvent, entry: AssetEntry) {
  menu.value?.handleClose();
  moveVisible.value = false;
  activeEntry.value = entry;
  const target = event.currentTarget as HTMLElement;
  const rect = event.type === "contextmenu" ? new DOMRect(event.clientX, event.clientY, 0, 0) : target.getBoundingClientRect();
  menuAnchor.value = { getBoundingClientRect: () => rect };
  await nextTick();
  menu.value?.handleOpen();
}

function closeMenu() {
  moveVisible.value = false;
  menu.value?.handleClose();
}

function showError(error: unknown) {
  if (error === "cancel" || error === "close") return;
  ElMessage.error(axios.isAxiosError<{ message: string }>(error) ? error.response?.data.message || error.message : (error as Error).message);
}

async function relocate(entry: AssetEntry, target: string) {
  busy.value = true;
  try {
    await axios.post("/api/assets/rename", { path: entry.path, target });
    emit("changed", entry.path, target);
  } finally {
    busy.value = false;
  }
}

async function moveTo(directory: string) {
  const entry = activeEntry.value!;
  closeMenu();
  try {
    await relocate(entry, directory === "." ? entry.name : directory + "/" + entry.name);
  } catch (error) {
    showError(error);
  }
}

async function createMoveFolder() {
  const entry = activeEntry.value!;
  const root = remoteRoot(entry.path);
  closeMenu();
  try {
    const { value } = await ElMessageBox.prompt(root ? `新文件夹将创建在远端文件夹“${root}”中` : "新文件夹将创建在素材库根目录", "新建文件夹", {
      inputValue: "新建文件夹",
      inputPattern: /^[^\\/]+$/,
      inputValidator: value => !!value?.trim() || "请输入文件夹名称",
      inputErrorMessage: "名称不能包含斜杠",
      confirmButtonText: "创建并移动",
      cancelButtonText: "取消",
    });
    const path = root ? `${root}/${value.trim()}` : value.trim();
    await axios.post("/api/assets/mkdir", { path });
    await relocate(entry, path + "/" + entry.name);
  } catch (error) {
    showError(error);
    emit("changed");
  }
}

const markVisible = ref(false);
const markEntry = shallowRef<AssetEntry>();
const markTags = ref<string[]>([]);
const markColor = ref<AssetColor | null>(null);
const markRating = ref(0);
const allTags = computed(() => {
  const tags = new Set<string>();
  function collect(items: AssetEntry[]) {
    for (const item of items) {
      item.tags?.forEach(tag => tags.add(tag));
      if (item.children) collect(item.children);
    }
  }
  collect(props.entries);
  return [...tags].toSorted((left, right) => left.localeCompare(right, "zh-CN", { numeric: true }));
});

function openMark(entry: AssetEntry) {
  markEntry.value = entry;
  markTags.value = [...entry.tags ?? []];
  markColor.value = entry.color ?? null;
  markRating.value = entry.rating ?? 0;
  markVisible.value = true;
}

async function saveMark() {
  const entry = markEntry.value;
  if (!entry || busy.value) return;
  busy.value = true;
  try {
    await axios.post("/api/assets/mark", { path: entry.path, tags: markTags.value, color: markColor.value, rating: markRating.value });
    markVisible.value = false;
    emit("changed");
  } catch (error) {
    showError(error);
  } finally {
    busy.value = false;
  }
}

async function handleCommand(command: string) {
  if (command === "move") {
    moveVisible.value = true;
    return;
  }
  const entry = activeEntry.value!;
  const parent = parentPath.value;
  closeMenu();
  if (command === "mark") return openMark(entry);
  try {
    if (command === "insert") await props.insert?.(entry.path);
    if (command === "download") {
      // ACT: 与全局下载一致，部分 WebView2 环境下 blob 响应读大视频会失败，改读 ArrayBuffer 再自建 Blob；读取时短暂占用双份内存。
      await saveFile(() => axios.get<ArrayBuffer>("/api/assets/read", { params: { path: entry.path, download: true }, responseType: "arraybuffer" })
        .then(({ data, headers }) => new Blob([data], { type: String(headers["content-type"] || "") })), entry.name);
    }
    if (command === "rename") {
      const { value } = await ElMessageBox.prompt("名称", "重命名", {
        inputValue: entry.name,
        inputPattern: /^[^\\/]+$/,
        inputValidator: value => !!value?.trim() || "请输入名称",
        inputErrorMessage: "名称不能包含斜杠",
        confirmButtonText: "保存",
        cancelButtonText: "取消",
      });
      await relocate(entry, parent === "." ? value.trim() : parent + "/" + value.trim());
    }
    if (command === "removeRemote") {
      await ElMessageBox.confirm(`移除后素材库不再显示远端文件夹“${entry.name}”，远端的文件不会被删除。`, "移除远端文件夹", { confirmButtonText: "移除", cancelButtonText: "取消" });
      busy.value = true;
      try {
        await axios.delete("/api/assets/remotes/remove", { data: { name: entry.name }, headers: { "x-toonflow-workspace": "1" } });
        emit("changed", entry.path);
      } finally {
        busy.value = false;
      }
    }
    if (command === "delete") {
      await ElMessageBox.confirm(entry.type === "directory"
        ? `确定删除文件夹“${entry.name}”及其全部内容？此操作无法撤销。`
        : "确定删除“" + entry.name + "”？", "删除素材", { type: "warning", confirmButtonText: "删除", cancelButtonText: "取消" });
      busy.value = true;
      try {
        await axios.delete("/api/assets/remove", { data: { path: entry.path } });
        emit("changed", entry.path);
      } finally {
        busy.value = false;
      }
    }
  } catch (error) {
    showError(error);
  }
}

defineExpose({ openMenu });
</script>

<style lang="scss" scoped>
.markForm {
  :deep(.el-form-item) { margin-bottom: 20px; }
  :deep(.el-form-item__label) { margin-bottom: 6px; color: var(--el-text-color-secondary); font-size: 13px; line-height: 20px; }
  .tagItem { margin-bottom: 0; }

  .colorPicker {
    display: flex;
    justify-content: space-between;
    width: 100%;

    .colorOption {
      width: 24px;
      height: 24px;
      padding: 0;
      border: 1px solid var(--el-border-color);
      border-radius: 50%;
      cursor: pointer;

      &.active { border: 2px solid var(--el-color-primary); box-shadow: inset 0 0 0 2px var(--el-bg-color); }
      &:disabled { cursor: not-allowed; }
    }
  }
}

.moveTrigger {
  display: flex;
  align-items: center;
  width: 100%;
}

.moveLabel {
  flex: 1;
  min-width: 132px;
}

.moveDestinations {
  .el-button {
    display: flex;
    justify-content: flex-start;
    width: 100%;
    margin: 0;
    padding: 8px;
    font-weight: normal;

    :deep(> span) {
      display: block;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }
}
</style>
