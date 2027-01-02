import { ref } from "vue";
import { defineStore } from "pinia";
import { BusinessConflictError } from "@/lib/businessDocument";
import { addBusinessRecord, readBusinessRecords, updateBusinessRecord, type BusinessRecord } from "@/lib/businessRecords";
import { ensureShotRowIds, normalizeShotRows, type StoryboardShot } from "@/lib/storyboardScript";
import {
  applyScriptRowsToStoryboard,
  applyStoryboardScriptSync,
  buildStoryboardScriptPreview,
  normalizeScriptRows,
  removeStoryboardRowForScriptRow,
  type ScriptSyncResult,
  type ScriptToStoryboardConflict,
  type StoryboardScriptPreview,
  type StoryboardScriptRow,
} from "@/lib/storyboardScriptSync";

export type ScriptSyncState = "idle" | "syncing" | "success" | "error" | "conflict";

export interface ScriptSyncStatus {
  state: ScriptSyncState;
  message: string;
  updatedAt: number;
}

export interface SyncFromStoryboardOptions {
  sourceRecordId?: string | null;
  skipConflicts?: boolean;
  silent?: boolean;
}

export interface SyncScriptToStoryboardResult {
  linked: boolean;
  conflicts: ScriptToStoryboardConflict[];
}

export const useStoryboardScriptStore = defineStore("storyboardScript", () => {
  const directory = ref<string | null>(null);
  const loadedDirectory = ref<string | null>(null);
  const record = ref<BusinessRecord | null>(null);
  const rows = ref<StoryboardScriptRow[]>([]);
  const loading = ref(false);
  const saving = ref(false);
  const revision = ref(0);
  const status = ref<ScriptSyncStatus>({ state: "idle", message: "", updatedAt: 0 });
  let loadRequest = 0;

  function setStatus(state: ScriptSyncState, message: string) {
    status.value = { state, message, updatedAt: Date.now() };
  }

  function handleSyncError(error: unknown, prefix: string) {
    const message = error instanceof Error ? error.message : String(error);
    const conflict = error instanceof BusinessConflictError || /其他窗口|冲突/.test(message);
    setStatus(conflict ? "conflict" : "error", `${conflict ? "同步冲突" : prefix}：${message}`);
  }

  function linkedStoryboardId() {
    const value = record.value?.fields.sourceRecordId;
    return typeof value === "string" && value ? value : null;
  }

  function isLinkedToStoryboard(storyboardRecordId?: string | null) {
    return Boolean(storyboardRecordId) && linkedStoryboardId() === storyboardRecordId;
  }

  async function load(dir: string) {
    if (!dir) throw new Error("请先选择工作目录");
    const request = ++loadRequest;
    if (directory.value !== dir) {
      rows.value = [];
      record.value = null;
      status.value = { state: "idle", message: "", updatedAt: 0 };
    }
    directory.value = dir;
    loading.value = true;
    try {
      const records = await readBusinessRecords(dir, "storyboardScript");
      if (request !== loadRequest) return;
      const latest = [...records].reverse().find(item => Array.isArray(item.fields.rows)) ?? null;
      record.value = latest;
      rows.value = normalizeScriptRows(latest?.fields.rows);
      loadedDirectory.value = dir;
      revision.value += 1;
    } finally {
      if (request === loadRequest) loading.value = false;
    }
  }

  async function ensureLoaded(dir: string) {
    if (loadedDirectory.value !== dir) await load(dir);
  }

  async function refresh(dir?: string) {
    const target = dir ?? directory.value;
    if (!target) return;
    await load(target);
  }

  function reset() {
    loadRequest += 1;
    directory.value = null;
    loadedDirectory.value = null;
    record.value = null;
    rows.value = [];
    loading.value = false;
    saving.value = false;
    status.value = { state: "idle", message: "", updatedAt: 0 };
    revision.value += 1;
  }

  async function persistScriptRecord(dir: string, nextRows: StoryboardScriptRow[], sourceRecordId?: string | null, keepRowIdentity = false) {
    const now = Date.now();
    const fields = {
      version: 1,
      ...(record.value?.fields ?? {}),
      ...(sourceRecordId !== undefined ? { sourceRecordId } : {}),
      rows: nextRows,
      syncedAt: now,
    };
    const payload = {
      title: record.value?.title || `分镜剧本 ${new Date(now).toLocaleString()}`,
      status: "done",
      fields,
    };
    const saved = record.value
      ? await updateBusinessRecord(dir, "storyboardScript", record.value.id, payload)
      : await addBusinessRecord(dir, "storyboardScript", payload);
    record.value = saved;
    if (keepRowIdentity && rows.value.length === nextRows.length) {
      nextRows.forEach((row, index) => Object.assign(rows.value[index]!, row));
    } else {
      rows.value = nextRows;
    }
    revision.value += 1;
    return saved;
  }

  function previewFromStoryboard(storyboardRows: StoryboardShot[]): StoryboardScriptPreview {
    return buildStoryboardScriptPreview(ensureShotRowIds(storyboardRows), rows.value);
  }

  async function syncFromStoryboard(
    dir: string,
    storyboardRows: StoryboardShot[],
    options: SyncFromStoryboardOptions = {},
  ): Promise<ScriptSyncResult> {
    if (!dir) throw new Error("请先选择工作目录");
    await ensureLoaded(dir);
    saving.value = true;
    setStatus("syncing", "正在同步到分镜剧本…");
    try {
      const result = applyStoryboardScriptSync(ensureShotRowIds(storyboardRows), rows.value, {
        skipConflicts: options.skipConflicts,
      });
      const sourceRecordId = options.sourceRecordId !== undefined ? options.sourceRecordId : linkedStoryboardId();
      await persistScriptRecord(dir, result.rows, sourceRecordId);
      const { preview } = result;
      if (preview.conflicts.length) {
        setStatus("conflict", `同步完成，存在 ${preview.conflicts.length} 处冲突：已保留自定义备注`);
      } else {
        const action = options.silent ? "已自动同步到分镜剧本" : "同步成功";
        setStatus("success", `${action}：新增 ${preview.added} 条，修改 ${preview.modified} 处，删除 ${preview.removed} 条，保留备注 ${preview.preserved} 条`);
      }
      return result;
    } catch (error) {
      handleSyncError(error, options.silent ? "分镜剧本自动同步失败" : "同步失败");
      throw error;
    } finally {
      saving.value = false;
    }
  }

  async function persistScriptRows(dir: string, nextRows: StoryboardScriptRow[]) {
    if (!dir) throw new Error("请先选择工作目录");
    await ensureLoaded(dir);
    saving.value = true;
    try {
      await persistScriptRecord(dir, normalizeScriptRows(nextRows), linkedStoryboardId(), true);
      setStatus("success", "分镜剧本已保存");
    } catch (error) {
      handleSyncError(error, "保存失败");
      throw error;
    } finally {
      saving.value = false;
    }
  }

  /** 把分镜剧本的新增、编辑、删除同步回关联的分镜生成记录。 */
  async function syncScriptToStoryboard(
    dir: string,
    nextRows: StoryboardScriptRow[],
    options: { deletedRow?: StoryboardScriptRow } = {},
  ): Promise<SyncScriptToStoryboardResult> {
    if (!dir) throw new Error("请先选择工作目录");
    await ensureLoaded(dir);
    saving.value = true;
    setStatus("syncing", "正在同步修改到分镜生成…");
    try {
      const storyboardRecordId = linkedStoryboardId();
      const records = storyboardRecordId ? await readBusinessRecords(dir, "storyboard") : [];
      const linked = storyboardRecordId ? records.find(item => item.id === storyboardRecordId) : undefined;
      let scriptRows = normalizeScriptRows(nextRows);
      let conflicts: ScriptToStoryboardConflict[] = [];
      if (linked) {
        let storyboardRows = ensureShotRowIds(normalizeShotRows(linked.fields.rows));
        if (options.deletedRow) {
          const deleted = options.deletedRow;
          if (deleted.sourceId || !deleted.manual) {
            storyboardRows = removeStoryboardRowForScriptRow(deleted, storyboardRows);
          }
        }
        const result = applyScriptRowsToStoryboard(scriptRows, storyboardRows);
        storyboardRows = result.storyboardRows;
        scriptRows = result.scriptRows;
        conflicts = result.conflicts;
        await updateBusinessRecord(dir, "storyboard", linked.id, {
          fields: { ...linked.fields, rows: storyboardRows, savedAt: Date.now() },
        });
      }
      await persistScriptRecord(dir, scriptRows, linked?.id ?? undefined, true);
      if (conflicts.length) {
        setStatus("conflict", `已同步到分镜生成，但存在 ${conflicts.length} 处冲突：分镜剧本修改已生效`);
      } else if (linked) {
        setStatus("success", "分镜剧本修改已同步到分镜生成");
      } else {
        setStatus("success", "分镜剧本已保存，未找到关联的分镜生成记录");
      }
      return { linked: Boolean(linked), conflicts };
    } catch (error) {
      handleSyncError(error, "同步到分镜生成失败");
      throw error;
    } finally {
      saving.value = false;
    }
  }

  return {
    directory,
    record,
    rows,
    loading,
    saving,
    revision,
    status,
    setStatus,
    load,
    ensureLoaded,
    refresh,
    reset,
    isLinkedToStoryboard,
    previewFromStoryboard,
    syncFromStoryboard,
    persistScriptRows,
    syncScriptToStoryboard,
  };
});
