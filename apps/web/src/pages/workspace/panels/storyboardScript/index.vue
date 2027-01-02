<template>
  <div class="storyboardScriptPanel">
    <header class="ssHeader">
      <div>
        <h2 class="ssTitle">分镜剧本</h2>
        <p class="ssSubtitle">与分镜生成双向联动，仅覆盖关联字段并保留自定义备注</p>
      </div>
      <div class="ssActions">
        <el-button size="small" :icon="Refresh" :loading="syncing" :disabled="!directory || loading" @click="openSyncPreview">从分镜生成同步</el-button>
        <el-button size="small" :loading="loading" :disabled="!directory" @click="refresh">刷新</el-button>
        <el-button size="small" :icon="Plus" :disabled="!directory" @click="addRow">新增条目</el-button>
        <el-button size="small" type="primary" :loading="saving" :disabled="!directory || !rows.length" @click="saveAll">保存</el-button>
      </div>
    </header>

    <el-alert
      v-if="store.status.message"
      :title="store.status.message"
      :type="statusAlertType"
      :closable="false"
      show-icon
      class="ssStatusAlert"
    />

    <section class="ssSection">
      <el-table v-loading="loading" :data="rows" row-key="id" size="small" border class="ssTable" empty-text="暂无分镜剧本，可从分镜生成同步或手动新增条目">
        <el-table-column label="镜号" width="80">
          <template #default="{ row }">
            <el-input v-model="row.shot" size="small" :aria-label="`镜号`" @input="onLinkedEdit" />
          </template>
        </el-table-column>
        <el-table-column label="景别" width="90">
          <template #default="{ row }">
            <el-input v-model="row.shotSize" size="small" :aria-label="`景别`" @input="onLinkedEdit" />
          </template>
        </el-table-column>
        <el-table-column label="运镜方式" width="100">
          <template #default="{ row }">
            <el-input v-model="row.camera" size="small" :aria-label="`运镜方式`" @input="onLinkedEdit" />
          </template>
        </el-table-column>
        <el-table-column label="场景描述" min-width="200">
          <template #default="{ row }">
            <el-input v-model="row.sceneDescription" size="small" type="textarea" :autosize="{ minRows: 1, maxRows: 4 }" :aria-label="`场景描述`" @input="onLinkedEdit" />
          </template>
        </el-table-column>
        <el-table-column label="角色" width="110">
          <template #default="{ row }">
            <el-input v-model="row.character" size="small" :aria-label="`角色`" @input="onLinkedEdit" />
          </template>
        </el-table-column>
        <el-table-column label="台词内容" min-width="180">
          <template #default="{ row }">
            <el-input v-model="row.dialogue" size="small" type="textarea" :autosize="{ minRows: 1, maxRows: 4 }" :aria-label="`台词内容`" @input="onLinkedEdit" />
          </template>
        </el-table-column>
        <el-table-column label="时长标注" width="96">
          <template #default="{ row }">
            <el-input v-model="row.duration" size="small" :aria-label="`时长标注`" @input="onLinkedEdit" />
          </template>
        </el-table-column>
        <el-table-column label="情绪" width="90">
          <template #default="{ row }">
            <el-input v-model="row.emotion" size="small" :aria-label="`情绪`" @input="onLinkedEdit" />
          </template>
        </el-table-column>
        <el-table-column label="场景" width="130">
          <template #default="{ row }">
            <el-input v-model="row.sceneId" size="small" placeholder="场景 ID" :aria-label="`场景`" @input="onLinkedEdit" />
          </template>
        </el-table-column>
        <el-table-column label="画面备注" min-width="160">
          <template #default="{ row }">
            <el-input v-model="row.note" size="small" type="textarea" :autosize="{ minRows: 1, maxRows: 3 }" :aria-label="`画面备注`" @input="onNoteEdit" />
          </template>
        </el-table-column>
        <el-table-column label="额外备注" min-width="160">
          <template #default="{ row }">
            <el-input v-model="row.extraNote" size="small" type="textarea" :autosize="{ minRows: 1, maxRows: 3 }" :aria-label="`额外备注`" @input="onNoteEdit" />
          </template>
        </el-table-column>
        <el-table-column label="来源" width="96">
          <template #default="{ row }">
            <el-tag size="small" :type="row.manual ? 'info' : 'success'">{{ row.manual ? "手动" : "分镜生成" }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="80" fixed="right">
          <template #default="{ row, $index }">
            <el-button size="small" text type="danger" :disabled="syncing || saving" :aria-label="`删除第 ${$index + 1} 条分镜剧本`" @click="removeRow($index, row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </section>

    <syncPreviewDialog
      v-model="previewVisible"
      :preview="preview"
      :loading="syncing"
      title="从分镜生成同步到分镜剧本"
      @confirm="confirmSync"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { IconRefresh as Refresh, IconPlus as Plus } from "@tabler/icons-vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { useStoryboardScriptStore } from "@/stores/storyboardScript";
import { readBusinessRecords } from "@/lib/businessRecords";
import { ensureShotRowIds, normalizeShotRows, type StoryboardShot } from "@/lib/storyboardScript";
import {
  createManualScriptRow,
  type StoryboardScriptPreview,
  type StoryboardScriptRow,
} from "@/lib/storyboardScriptSync";
import syncPreviewDialog from "./syncPreviewDialog.vue";

const workspace = useWorkspaceStore();
const store = useStoryboardScriptStore();
const rows = computed(() => store.rows);
const directory = computed(() => workspace.project?.directory ?? "");
const loading = computed(() => store.loading);
const saving = computed(() => store.saving);

const syncing = ref(false);
const previewVisible = ref(false);
const preview = ref<StoryboardScriptPreview>(emptyPreview());
const pendingStoryboardRows = ref<StoryboardShot[]>([]);
const pendingStoryboardRecordId = ref<string | null>(null);
let syncTimer: ReturnType<typeof setTimeout> | undefined;
let saveOnlyTimer: ReturnType<typeof setTimeout> | undefined;

const statusAlertType = computed<"success" | "error" | "warning" | "info">(() => {
  if (store.status.state === "success") return "success";
  if (store.status.state === "error") return "error";
  if (store.status.state === "conflict") return "warning";
  return "info";
});

function emptyPreview(): StoryboardScriptPreview {
  return { changes: [], conflicts: [], added: 0, modified: 0, removed: 0, preserved: 0, hasChanges: false };
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function clearTimers() {
  if (syncTimer) { clearTimeout(syncTimer); syncTimer = undefined; }
  if (saveOnlyTimer) { clearTimeout(saveOnlyTimer); saveOnlyTimer = undefined; }
}

function onLinkedEdit() {
  if (saveOnlyTimer) { clearTimeout(saveOnlyTimer); saveOnlyTimer = undefined; }
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = undefined;
    void runReverseSync();
  }, 600);
}

function onNoteEdit() {
  if (saveOnlyTimer) clearTimeout(saveOnlyTimer);
  saveOnlyTimer = setTimeout(() => {
    saveOnlyTimer = undefined;
    void runSaveOnly();
  }, 600);
}

async function runReverseSync() {
  const dir = directory.value;
  if (!dir) return;
  try {
    const result = await store.syncScriptToStoryboard(dir, store.rows);
    if (result.conflicts.length) ElMessage.warning(`已同步到分镜生成，但存在 ${result.conflicts.length} 处冲突`);
  } catch (error) {
    ElMessage.error(`同步到分镜生成失败：${errorText(error)}`);
  }
}

async function runSaveOnly() {
  const dir = directory.value;
  if (!dir) return;
  try {
    await store.persistScriptRows(dir, store.rows);
  } catch (error) {
    ElMessage.error(`保存分镜剧本失败：${errorText(error)}`);
  }
}

async function loadData(dir: string) {
  try {
    await store.load(dir);
  } catch (error) {
    ElMessage.error(`读取分镜剧本失败：${errorText(error)}`);
  }
}

async function refresh() {
  const dir = directory.value;
  if (!dir) { ElMessage.warning("请先选择工作目录"); return; }
  try {
    await store.refresh(dir);
    ElMessage.success("分镜剧本已刷新");
  } catch (error) {
    ElMessage.error(`刷新分镜剧本失败：${errorText(error)}`);
  }
}

function addRow() {
  const dir = directory.value;
  if (!dir) { ElMessage.warning("请先选择工作目录"); return; }
  store.rows.push(createManualScriptRow(store.rows.length));
  onLinkedEdit();
}

async function removeRow(index: number, row: unknown) {
  const dir = directory.value;
  if (!dir) return;
  clearTimers();
  store.rows.splice(index, 1);
  syncing.value = true;
  try {
    const result = await store.syncScriptToStoryboard(dir, store.rows, { deletedRow: row as StoryboardScriptRow });
    if (result.conflicts.length) ElMessage.warning(`已删除条目，但存在 ${result.conflicts.length} 处冲突`);
    else ElMessage.success("已删除条目并同步到分镜生成");
  } catch (error) {
    ElMessage.error(`删除同步失败：${errorText(error)}`);
  } finally {
    syncing.value = false;
  }
}

async function saveAll() {
  const dir = directory.value;
  if (!dir) { ElMessage.warning("请先选择工作目录"); return; }
  clearTimers();
  try {
    const result = await store.syncScriptToStoryboard(dir, store.rows);
    if (result.conflicts.length) ElMessage.warning(`已保存，但存在 ${result.conflicts.length} 处冲突`);
    else ElMessage.success(store.status.message || "分镜剧本已保存");
  } catch (error) {
    ElMessage.error(`保存失败：${errorText(error)}`);
  }
}

async function openSyncPreview() {
  const dir = directory.value;
  if (!dir) { ElMessage.warning("请先选择工作目录"); return; }
  syncing.value = true;
  try {
    await store.ensureLoaded(dir);
    const records = await readBusinessRecords(dir, "storyboard");
    const latest = [...records].reverse().find(item => Array.isArray(item.fields.rows));
    if (!latest) {
      ElMessage.warning("当前项目还没有分镜生成记录，请先在分镜生成面板生成并保存分镜");
      return;
    }
    const storyboardRows = ensureShotRowIds(normalizeShotRows(latest.fields.rows));
    if (!storyboardRows.length) {
      ElMessage.warning("最新分镜生成记录没有镜头数据");
      return;
    }
    pendingStoryboardRows.value = storyboardRows;
    pendingStoryboardRecordId.value = latest.id;
    preview.value = store.previewFromStoryboard(storyboardRows);
    previewVisible.value = true;
  } catch (error) {
    ElMessage.error(`生成同步预览失败：${errorText(error)}`);
  } finally {
    syncing.value = false;
  }
}

async function confirmSync(skipConflicts: boolean) {
  const dir = directory.value;
  if (!dir) { previewVisible.value = false; return; }
  syncing.value = true;
  try {
    const result = await store.syncFromStoryboard(dir, pendingStoryboardRows.value, {
      sourceRecordId: pendingStoryboardRecordId.value,
      skipConflicts,
    });
    previewVisible.value = false;
    if (result.preview.conflicts.length) {
      ElMessage.warning(`同步完成，存在 ${result.preview.conflicts.length} 处冲突，已保留自定义备注`);
    } else {
      ElMessage.success(store.status.message || "分镜剧本同步成功");
    }
    window.dispatchEvent(new CustomEvent("toonflow:storyboard-script-sync", {
      detail: { directory: dir, at: Date.now(), source: "storyboard" },
    }));
    try {
      await store.refresh(dir);
    } catch {
      // 页面已使用内存中的同步结果，刷新失败不覆盖成功状态。
    }
  } catch (error) {
    ElMessage.error(`同步失败：${errorText(error)}`);
  } finally {
    syncing.value = false;
  }
}

function handleExternalSync(event: Event) {
  const detail = (event as CustomEvent<{ directory?: string; source?: string }>).detail;
  const dir = directory.value;
  if (!dir || !detail?.directory || detail.directory !== dir) return;
  void store.refresh(dir).catch(() => undefined);
}

function flushPending(dir: string) {
  if (syncTimer) {
    clearTimers();
    void store.syncScriptToStoryboard(dir, store.rows).catch(() => undefined);
  } else if (saveOnlyTimer) {
    clearTimers();
    void store.persistScriptRows(dir, store.rows).catch(() => undefined);
  }
}

watch(() => workspace.project?.directory, async (dir, previous) => {
  if (previous && previous !== dir) flushPending(previous);
  clearTimers();
  previewVisible.value = false;
  pendingStoryboardRows.value = [];
  pendingStoryboardRecordId.value = null;
  if (!dir) {
    store.reset();
    return;
  }
  await loadData(dir);
}, { immediate: true });

onMounted(() => {
  window.addEventListener("toonflow:storyboard-script-sync", handleExternalSync);
});

onBeforeUnmount(() => {
  window.removeEventListener("toonflow:storyboard-script-sync", handleExternalSync);
  const dir = directory.value;
  if (dir) flushPending(dir);
  else clearTimers();
});
</script>

<style scoped lang="scss">
.storyboardScriptPanel {
  height: 100%;
  overflow: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ssHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;

  .ssTitle { margin: 0; font-size: 18px; font-weight: 600; }
  .ssSubtitle { margin: 4px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
  .ssActions { display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
}

.ssStatusAlert { margin: 0; }

.ssSection {
  border: 1px solid var(--el-border-color-light);
  border-radius: 10px;
  padding: 12px;
  min-width: 0;
}

.ssTable { width: 100%; }
</style>
