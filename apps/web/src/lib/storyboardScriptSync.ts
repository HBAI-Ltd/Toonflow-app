import { createShotRowId, type StoryboardShot } from "./storyboardScript";

export interface StoryboardLinkedFields {
  shot: string;
  shotSize: string;
  camera: string;
  sceneDescription: string;
  character: string;
  dialogue: string;
  duration: string;
  emotion: string;
  sceneId: string;
}

export interface StoryboardScriptRow extends StoryboardLinkedFields {
  id: string;
  sourceId: string;
  note: string;
  extraNote: string;
  manual: boolean;
  base?: StoryboardLinkedFields;
  updatedAt?: number;
}

export type ScriptSyncChangeKind = "added" | "modified" | "removed" | "preserved";

export interface ScriptSyncChange {
  kind: ScriptSyncChangeKind;
  rowId: string;
  shot: string;
  field?: keyof StoryboardLinkedFields;
  fieldLabel?: string;
  before?: string;
  after?: string;
  conflict?: boolean;
  applied?: boolean;
  preservedNote?: string;
}

export interface StoryboardScriptPreview {
  changes: ScriptSyncChange[];
  conflicts: ScriptSyncChange[];
  added: number;
  modified: number;
  removed: number;
  preserved: number;
  hasChanges: boolean;
}

export interface ScriptSyncOptions {
  /** 冲突字段保留分镜剧本当前内容，不用分镜生成覆盖。 */
  skipConflicts?: boolean;
  now?: number;
}

export interface ScriptSyncResult {
  rows: StoryboardScriptRow[];
  preview: StoryboardScriptPreview;
}

export interface ScriptToStoryboardConflict {
  rowId: string;
  shot: string;
  field: keyof StoryboardLinkedFields;
  fieldLabel: string;
  storyboardValue: string;
  scriptValue: string;
}

export interface ScriptToStoryboardResult {
  storyboardRows: StoryboardShot[];
  scriptRows: StoryboardScriptRow[];
  conflicts: ScriptToStoryboardConflict[];
}

export const scriptLinkedFieldLabels: Record<keyof StoryboardLinkedFields, string> = {
  shot: "镜头序号",
  shotSize: "景别",
  camera: "运镜方式",
  sceneDescription: "场景描述",
  character: "角色",
  dialogue: "台词内容",
  duration: "时长标注",
  emotion: "情绪",
  sceneId: "场景",
};

export const scriptLinkedFieldKeys = Object.keys(scriptLinkedFieldLabels) as (keyof StoryboardLinkedFields)[];

let scriptRowSeq = 0;

export function createScriptRowId() {
  scriptRowSeq += 1;
  return `script-${Date.now().toString(36)}-${scriptRowSeq}`;
}

function text(value: unknown, fallback = "") {
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return fallback;
  return String(value);
}

/** 把分镜生成的一行完整映射为分镜剧本的关联字段，保证字段无遗漏。 */
export function linkedFieldsFromShot(shot: StoryboardShot): StoryboardLinkedFields {
  return {
    shot: text(shot.shot),
    shotSize: text(shot.shotSize),
    camera: text(shot.camera),
    sceneDescription: text(shot.content),
    character: text(shot.character),
    dialogue: text(shot.dialogue),
    duration: text(shot.duration),
    emotion: text(shot.emotion),
    sceneId: typeof shot.sceneId === "string" ? shot.sceneId : "",
  };
}

export function linkedFieldsFromScriptRow(row: StoryboardScriptRow): StoryboardLinkedFields {
  return {
    shot: row.shot,
    shotSize: row.shotSize,
    camera: row.camera,
    sceneDescription: row.sceneDescription,
    character: row.character,
    dialogue: row.dialogue,
    duration: row.duration,
    emotion: row.emotion,
    sceneId: row.sceneId,
  };
}

function pickLinkedFields(source: Record<string, unknown>): StoryboardLinkedFields {
  return {
    shot: text(source.shot),
    shotSize: text(source.shotSize, "中景"),
    camera: text(source.camera, "固定"),
    // 兼容早期把画面内容写在 content 字段的数据。
    sceneDescription: text(source.sceneDescription ?? source.content),
    character: text(source.character),
    dialogue: text(source.dialogue, "无"),
    duration: text(source.duration, "3"),
    emotion: text(source.emotion, "平静"),
    sceneId: text(source.sceneId),
  };
}

export function normalizeScriptRows(raw: unknown): StoryboardScriptRow[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(item => item !== null && typeof item === "object" && !Array.isArray(item))
    .map(item => {
      const record = item as Record<string, unknown>;
      const linked = pickLinkedFields(record);
      const baseRecord = record.base && typeof record.base === "object" && !Array.isArray(record.base)
        ? pickLinkedFields(record.base as Record<string, unknown>)
        : undefined;
      return {
        ...(record as unknown as StoryboardScriptRow),
        ...linked,
        id: typeof record.id === "string" && record.id ? record.id : createScriptRowId(),
        sourceId: typeof record.sourceId === "string" ? record.sourceId : "",
        note: text(record.note),
        extraNote: text(record.extraNote),
        manual: record.manual === true,
        ...(baseRecord ? { base: baseRecord } : {}),
      };
    });
}

export function createManualScriptRow(index: number): StoryboardScriptRow {
  return {
    id: createScriptRowId(),
    sourceId: "",
    shot: String(index + 1),
    shotSize: "中景",
    camera: "固定",
    sceneDescription: "",
    character: "",
    dialogue: "无",
    duration: "3",
    emotion: "平静",
    sceneId: "",
    note: "",
    extraNote: "",
    manual: true,
    updatedAt: Date.now(),
  };
}

function fieldConflict(row: StoryboardScriptRow, field: keyof StoryboardLinkedFields, current: string, incoming: string) {
  if (!row.base) return false;
  const baseValue = row.base[field];
  // 双方都在上次同步后改成了不同值，才算冲突。
  return current !== baseValue && incoming !== baseValue && current !== incoming;
}

function findMatchIndex(scriptRows: StoryboardScriptRow[], used: Set<number>, shot: StoryboardShot, shotIndex: number) {
  const sourceId = typeof shot.rowId === "string" ? shot.rowId : "";
  if (sourceId) {
    const bySource = scriptRows.findIndex((row, index) => !used.has(index) && row.sourceId === sourceId);
    if (bySource >= 0) return bySource;
  }
  const shotNumber = text(shot.shot);
  const byShot = scriptRows.findIndex((row, index) => !used.has(index) && !row.manual && row.shot === shotNumber);
  if (byShot >= 0) return byShot;
  if (!sourceId && shotIndex < scriptRows.length && !used.has(shotIndex) && !scriptRows[shotIndex]!.manual) {
    return shotIndex;
  }
  return -1;
}

function buildSync(storyboardRows: StoryboardShot[], inputScriptRows: StoryboardScriptRow[], options: ScriptSyncOptions): ScriptSyncResult {
  const now = options.now ?? Date.now();
  const scriptRows = inputScriptRows.map(row => ({ ...row }));
  const used = new Set<number>();
  const rows: StoryboardScriptRow[] = [];
  const changes: ScriptSyncChange[] = [];

  storyboardRows.forEach((shot, shotIndex) => {
    const incoming = linkedFieldsFromShot(shot);
    const sourceId = typeof shot.rowId === "string" ? shot.rowId : "";
    const matchIndex = findMatchIndex(scriptRows, used, shot, shotIndex);
    if (matchIndex >= 0) {
      used.add(matchIndex);
      const existing = scriptRows[matchIndex]!;
      const current = linkedFieldsFromScriptRow(existing);
      const next: StoryboardScriptRow = {
        ...existing,
        ...incoming,
        ...(sourceId ? { sourceId } : {}),
        updatedAt: now,
      };
      for (const field of scriptLinkedFieldKeys) {
        const before = current[field];
        const after = incoming[field];
        if (before === after) continue;
        const conflict = fieldConflict(existing, field, before, after);
        const skipped = conflict && options.skipConflicts === true;
        (next as unknown as Record<string, string>)[field] = skipped ? before : after;
        changes.push({
          kind: "modified",
          rowId: existing.id,
          shot: incoming.shot || existing.shot,
          field,
          fieldLabel: scriptLinkedFieldLabels[field],
          before,
          after,
          conflict,
          applied: !skipped,
        });
      }
      // base 记录本次同步后的实际关联字段，供下一次冲突判断使用；无字段变化也写回 sourceId/base。
      next.base = linkedFieldsFromScriptRow(next);
      rows.push(next);
      return;
    }

    const id = createScriptRowId();
    const row: StoryboardScriptRow = {
      id,
      sourceId,
      ...incoming,
      note: "",
      extraNote: "",
      manual: false,
      base: { ...incoming },
      updatedAt: now,
    };
    rows.push(row);
    changes.push({ kind: "added", rowId: id, shot: incoming.shot || String(shotIndex + 1) });
  });

  scriptRows.forEach((row, index) => {
    if (used.has(index)) return;
    if (row.manual) {
      rows.push(row);
      return;
    }
    const preservedNote = [row.note, row.extraNote].map(item => item.trim()).filter(Boolean).join(" / ");
    if (preservedNote) {
      // 分镜生成已删除该镜头，但用户手写了备注：保留条目并转为手动条目，避免备注丢失。
      rows.push({ ...row, manual: true, sourceId: "", updatedAt: now });
      changes.push({ kind: "preserved", rowId: row.id, shot: row.shot, preservedNote });
      return;
    }
    changes.push({ kind: "removed", rowId: row.id, shot: row.shot });
  });

  const conflicts = changes.filter(change => change.conflict);
  const preview: StoryboardScriptPreview = {
    changes,
    conflicts,
    added: changes.filter(change => change.kind === "added").length,
    modified: changes.filter(change => change.kind === "modified").length,
    removed: changes.filter(change => change.kind === "removed").length,
    preserved: changes.filter(change => change.kind === "preserved").length,
    hasChanges: changes.length > 0,
  };
  return { rows, preview };
}

export function buildStoryboardScriptPreview(storyboardRows: StoryboardShot[], scriptRows: StoryboardScriptRow[]): StoryboardScriptPreview {
  return buildSync(storyboardRows, scriptRows, {}).preview;
}

export function applyStoryboardScriptSync(
  storyboardRows: StoryboardShot[],
  scriptRows: StoryboardScriptRow[],
  options: ScriptSyncOptions = {},
): ScriptSyncResult {
  return buildSync(storyboardRows, scriptRows, options);
}

/** 把分镜剧本的编辑、手动新增同步回分镜生成行；未出现在分镜剧本中的分镜行保持不动。 */
export function applyScriptRowsToStoryboard(
  inputScriptRows: StoryboardScriptRow[],
  inputStoryboardRows: StoryboardShot[],
  options: { now?: number } = {},
): ScriptToStoryboardResult {
  const now = options.now ?? Date.now();
  const storyboardRows = inputStoryboardRows.map(row => ({ ...row }));
  const usedStoryboard = new Set<number>();
  const conflicts: ScriptToStoryboardConflict[] = [];

  const scriptRows = inputScriptRows.map(row => {
    const incoming = linkedFieldsFromScriptRow(row);
    let matchIndex = -1;
    if (row.sourceId) {
      matchIndex = storyboardRows.findIndex((shot, index) => !usedStoryboard.has(index) && shot.rowId === row.sourceId);
    }
    if (matchIndex < 0 && row.shot) {
      matchIndex = storyboardRows.findIndex((shot, index) => !usedStoryboard.has(index) && shot.shot === row.shot);
    }
    if (matchIndex >= 0) {
      usedStoryboard.add(matchIndex);
      const existing = storyboardRows[matchIndex]!;
      const current = linkedFieldsFromShot(existing);
      if (row.base) {
        for (const field of scriptLinkedFieldKeys) {
          const baseValue = row.base[field];
          if (current[field] !== baseValue && current[field] !== incoming[field]) {
            conflicts.push({
              rowId: row.id,
              shot: incoming.shot || existing.shot,
              field,
              fieldLabel: scriptLinkedFieldLabels[field],
              storyboardValue: current[field],
              scriptValue: incoming[field],
            });
          }
        }
      }
      const rowId = existing.rowId ?? (row.sourceId || createShotRowId());
      const updated: StoryboardShot = {
        ...existing,
        rowId,
        shot: incoming.shot || existing.shot,
        shotSize: incoming.shotSize || existing.shotSize,
        camera: incoming.camera || existing.camera,
        content: incoming.sceneDescription,
        character: incoming.character,
        dialogue: incoming.dialogue,
        duration: incoming.duration,
        emotion: incoming.emotion,
        sceneId: incoming.sceneId,
      };
      storyboardRows[matchIndex] = updated;
      return { ...row, sourceId: rowId, base: linkedFieldsFromShot(updated), updatedAt: now };
    }

    const rowId = createShotRowId();
    const created: StoryboardShot = {
      rowId,
      shot: incoming.shot || String(storyboardRows.length + 1),
      shotSize: incoming.shotSize || "中景",
      camera: incoming.camera || "固定",
      content: incoming.sceneDescription,
      character: incoming.character,
      dialogue: incoming.dialogue || "无",
      duration: incoming.duration || "3",
      emotion: incoming.emotion || "平静",
      sceneId: incoming.sceneId,
    };
    storyboardRows.push(created);
    usedStoryboard.add(storyboardRows.length - 1);
    return { ...row, sourceId: rowId, base: linkedFieldsFromShot(created), updatedAt: now };
  });

  return { storyboardRows, scriptRows, conflicts };
}

export function removeStoryboardRowForScriptRow(scriptRow: StoryboardScriptRow, storyboardRows: StoryboardShot[]): StoryboardShot[] {
  const index = storyboardRows.findIndex(shot =>
    scriptRow.sourceId ? shot.rowId === scriptRow.sourceId : shot.shot === scriptRow.shot,
  );
  if (index < 0) return storyboardRows;
  return [...storyboardRows.slice(0, index), ...storyboardRows.slice(index + 1)];
}
