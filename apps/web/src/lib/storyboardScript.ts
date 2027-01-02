export interface StoryboardShot {
  shot: string;
  shotSize: string;
  camera: string;
  content: string;
  character: string;
  dialogue: string;
  duration: string;
  emotion: string;
  sceneId?: string;
  /** 稳定的行标识，用于分镜剧本双向同步；旧数据可缺省。 */
  rowId?: string;
}

let shotRowSeq = 0;

export function createShotRowId() {
  shotRowSeq += 1;
  return `shot-${Date.now().toString(36)}-${shotRowSeq}`;
}

/** 为缺少稳定标识的旧镜头行补齐 rowId；已有标识的行保持原对象。 */
export function ensureShotRowIds(rows: StoryboardShot[]): StoryboardShot[] {
  let changed = false;
  const next = rows.map(row => {
    if (row.rowId) return row;
    changed = true;
    return { ...row, rowId: createShotRowId() };
  });
  return changed ? next : rows;
}

function clampDuration(value: unknown) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "3";
  return String(Math.min(30, Math.max(1, number)));
}

export function normalizeShotRows(raw: unknown, limit = 40): StoryboardShot[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(item => item !== null && typeof item === "object")
    .slice(0, limit)
    .map((item, index) => {
      const row = item as Record<string, unknown>;
      return {
        shot: String(row.shot ?? index + 1),
        shotSize: String(row.shotSize ?? "中景"),
        camera: String(row.camera ?? "固定"),
        content: String(row.content ?? ""),
        character: String(row.character ?? ""),
        dialogue: String(row.dialogue ?? "无"),
        duration: clampDuration(row.duration),
        emotion: String(row.emotion ?? "平静"),
        sceneId: typeof row.sceneId === "string" ? row.sceneId : "",
        ...(typeof row.rowId === "string" && row.rowId ? { rowId: row.rowId } : {}),
      };
    });
}

export function groupShotsByScene(rows: StoryboardShot[], fallbackSceneId: string) {
  const groups = new Map<string, StoryboardShot[]>();
  for (const row of rows) {
    const sceneId = row.sceneId || fallbackSceneId;
    const group = groups.get(sceneId);
    if (group) group.push(row);
    else groups.set(sceneId, [row]);
  }
  return groups;
}

export function markdownCell(value: string) {
  return value.replace(/\r?\n/g, " ").replace(/\|/g, "／").trim();
}

export function buildStoryboardMarkdown(rows: StoryboardShot[], genre: string, platform: string) {
  const header = `# ${genre} · ${platform} 分镜脚本\n\n| 镜号 | 景别 | 运镜 | 画面内容 | 角色 | 对白 | 时长(秒) | 情绪 |\n| --- | --- | --- | --- | --- | --- | --- | --- |`;
  const body = rows
    .map(row => `| ${markdownCell(row.shot)} | ${markdownCell(row.shotSize)} | ${markdownCell(row.camera)} | ${markdownCell(row.content)} | ${markdownCell(row.character)} | ${markdownCell(row.dialogue)} | ${markdownCell(row.duration)} | ${markdownCell(row.emotion)} |`)
    .join("\n");
  return `${header}\n${body}\n`;
}

export function totalDuration(rows: StoryboardShot[]) {
  return rows.reduce((sum, row) => sum + (Number(row.duration) || 0), 0);
}

export function validateStoryboard(rows: StoryboardShot[], targetDuration = 0) {
  const warnings: string[] = [];
  const shotNumbers = new Set<string>();
  rows.forEach((row, index) => {
    const shot = row.shot || String(index + 1);
    if (shotNumbers.has(shot)) warnings.push(`镜号 ${shot} 重复`);
    shotNumbers.add(shot);
    if (!row.content.trim()) warnings.push(`第 ${shot} 镜缺少画面内容`);
    const duration = Number(row.duration);
    if (!Number.isFinite(duration) || duration < 1 || duration > 30) warnings.push(`第 ${shot} 镜时长需在 1-30 秒`);
  });
  const total = totalDuration(rows);
  if (targetDuration > 0 && Math.abs(total - targetDuration) > targetDuration * 0.2) {
    warnings.push(`总时长 ${total} 秒，与目标 ${targetDuration} 秒偏差超过 20%`);
  }
  return { total, warnings };
}

export function buildStoryboardCsv(rows: StoryboardShot[]) {
  const header = ["镜号", "景别", "运镜", "画面内容", "角色", "对白", "时长(秒)", "情绪"];
  const escape = (value: string) => `"${value.replace(/"/g, '""')}"`;
  const lines = [header, ...rows.map(row => [row.shot, row.shotSize, row.camera, row.content, row.character, row.dialogue, row.duration, row.emotion])];
  return lines.map(cols => cols.map(escape).join(",")).join("\r\n");
}

export function buildStoryboardJson(rows: StoryboardShot[], genre: string, platform: string) {
  return JSON.stringify({ genre, platform, generatedAt: new Date().toISOString(), rows }, null, 2);
}

/** 按当前顺序把镜号重排为 1..N；编号未变化的行保持原对象。 */
export function renumberShots(rows: StoryboardShot[]): StoryboardShot[] {
  return rows.map((row, index) => {
    const shot = String(index + 1);
    return row.shot === shot ? row : { ...row, shot };
  });
}

export type StoryboardDiffKind = "modified" | "added" | "removed";

export interface StoryboardDiff {
  kind: StoryboardDiffKind;
  shot: string;
  field?: string;
  currentValue?: string;
  historyValue?: string;
}

const diffFields: { key: keyof StoryboardShot; label: string }[] = [
  { key: "shot", label: "镜号" },
  { key: "shotSize", label: "景别" },
  { key: "camera", label: "运镜" },
  { key: "content", label: "画面内容" },
  { key: "character", label: "角色" },
  { key: "dialogue", label: "对白" },
  { key: "duration", label: "时长(秒)" },
  { key: "emotion", label: "情绪" },
];

/**
 * 按位置对比当前分镜与历史版本。
 * added 表示当前页面独有，removed 表示历史版本独有（当前页面已删除）。
 */
export function diffStoryboardRows(current: StoryboardShot[], history: StoryboardShot[]): StoryboardDiff[] {
  const diffs: StoryboardDiff[] = [];
  const length = Math.max(current.length, history.length);
  for (let index = 0; index < length; index++) {
    const now = current[index];
    const before = history[index];
    if (!now) {
      diffs.push({ kind: "removed", shot: before?.shot || String(index + 1) });
      continue;
    }
    if (!before) {
      diffs.push({ kind: "added", shot: now.shot || String(index + 1) });
      continue;
    }
    for (const { key, label } of diffFields) {
      const currentValue = String(now[key] ?? "");
      const historyValue = String(before[key] ?? "");
      if (currentValue === historyValue) continue;
      diffs.push({
        kind: "modified",
        shot: before.shot || String(index + 1),
        field: label,
        currentValue,
        historyValue,
      });
    }
  }
  return diffs;
}

export type StoryboardBatchPatch = Partial<Pick<StoryboardShot, "shotSize" | "camera" | "emotion" | "duration">>;

/** 把非空批量字段应用到指定行；空字符串表示保持原值。 */
export function applyBatchToShots(rows: StoryboardShot[], indices: number[], patch: StoryboardBatchPatch): StoryboardShot[] {
  const targets = new Set(indices.filter(index => Number.isInteger(index) && index >= 0 && index < rows.length));
  const entries = Object.entries(patch).filter(([, value]) => value !== undefined && value !== "");
  if (!targets.size || !entries.length) return rows;
  return rows.map((row, index) => {
    if (!targets.has(index)) return row;
    const next = { ...row };
    for (const [key, value] of entries) {
      (next as Record<string, string>)[key] = key === "duration" ? clampDuration(value) : String(value);
    }
    return next;
  });
}

export const storyboardPromptPlaceholders = [
  { key: "genre", label: "题材" },
  { key: "platform", label: "平台" },
  { key: "targetShots", label: "镜头数量" },
  { key: "targetDuration", label: "目标总时长（秒）" },
  { key: "aspectRatio", label: "画面比例" },
  { key: "visualStyle", label: "视觉风格" },
  { key: "aiLabelNote", label: "AI 标注说明" },
  { key: "story", label: "故事内容" },
] as const;

export const defaultStoryboardPromptTemplate = [
  "你是资深漫剧分镜师。请把下面的故事改编为可直接拍摄的分镜脚本。",
  "题材：{{genre}}；目标平台：{{platform}}；画面比例：{{aspectRatio}}；视觉风格：{{visualStyle}}。",
  "镜头数量：{{targetShots}} 镜；目标总时长约 {{targetDuration}} 秒。{{aiLabelNote}}",
  "故事：{{story}}",
  "只输出一个 markdown 表格，不要任何解释。表头必须严格为：",
  "| 镜号 | 景别 | 运镜 | 画面内容 | 角色 | 对白 | 时长(秒) | 情绪 |",
  "要求：",
  "1. 景别只用远景/全景/中景/近景/特写；运镜只用固定/推/拉/摇/移/跟。",
  "2. 对白没有时写「无」，旁白写「旁白：…」。",
  "3. 时长 1-8 秒；情绪从平静/温馨/紧张/悬疑/悲伤/愤怒/热血/期待中选择。",
  "4. 正好输出 {{targetShots}} 行数据，所有镜头时长合计接近 {{targetDuration}} 秒。",
].join("\n");

/** 替换模板中的 {{占位符}}，未提供的占位符保持原样。 */
export function renderStoryboardPrompt(template: string, values: Record<string, string>) {
  return template.replace(/\{\{\s*([\w]+)\s*\}\}/g, (match, key: string) => values[key] ?? match);
}
