import { join, relative, sep } from "node:path";
import { readFile, readdir, stat, writeAtomic, type Dirent } from "@toonflow/file";
import { WorldStateSchema, checkTransitionMatch, type ShotCard } from "@toonflow/world-state";

// ACT: A 档成片物料包编排。只生成可离线打开的清单与文件索引，不做视频合成。
// B 档（ffmpeg 合成）待产品确认后另立实现，避免本模块同时承担编码与编排。

export interface ExportManifestFile {
  /** 工作区内相对路径，统一使用 / 分隔 */
  path: string;
  bytes: number;
}

export interface ExportManifestShot {
  shotId: string;
  /** 镜头顺序，从 0 开始 */
  order?: number;
  /** 镜头时长（毫秒），用于成片档位 */
  durationMs?: number;
  modelId?: string;
  tier?: string;
}

export interface ExportShot extends ExportManifestShot {
  imagePath?: string;
  audioPath?: string;
}

/** 导出校验提示：只报告镜号连续与首尾帧对齐，不阻断清单生成。 */
export interface ExportManifestWarning {
  code: string;
  shotId: string;
  field: string;
  message: string;
}

export interface ExportSource {
  projectRef: string;
  shots: ExportShot[];
  /** 缺失素材的镜头 id，不阻断 A 档清单生成 */
  missing: string[];
  warnings: ExportManifestWarning[];
}

export interface ExportManifest {
  toonflowExport: true;
  version: 1;
  /** 物料包档位；A 档明确不是成片视频 */
  format: "manifest";
  projectRef: string;
  generatedAt: number;
  files: ExportManifestFile[];
  shots: ExportManifestShot[];
  warnings: ExportManifestWarning[];
  aigc: {
    labeled: true;
    label: string;
    watermark?: boolean;
    c2paSigned?: false;
    c2paStatus?: "pending";
  };
}

export interface ExportManifestInput {
  projectRef: string;
  files: ExportManifestFile[];
  shots: ExportManifestShot[];
  warnings?: ExportManifestWarning[];
  generatedAt?: number;
}

export interface ManifestExportResult {
  /** 相对于工作区目录的清单路径 */
  manifestPath: string;
  manifest: ExportManifest;
}

// ACT: 单次导出最多索引 10000 个文件，避免超大工作区把整目录扫成 O(n) 卡死；
// 超出后由路由按 EXPORT_UNSUPPORTED 返回，后续可改成流式分批。
const maxExportFiles = 10000;

export function buildExportManifest(input: ExportManifestInput): ExportManifest {
  return {
    toonflowExport: true,
    version: 1,
    format: "manifest",
    projectRef: input.projectRef,
    generatedAt: input.generatedAt ?? Date.now(),
    files: input.files,
    shots: input.shots,
    warnings: input.warnings ?? [],
    aigc: { labeled: true, label: "AI生成 · Toonflow", watermark: true, c2paSigned: false, c2paStatus: "pending" },
  };
}

async function collectFiles(root: string): Promise<ExportManifestFile[]> {
  const files: ExportManifestFile[] = [];

  async function walk(current: string): Promise<void> {
    const entries = await readdir(current, { withFileTypes: true }) as Dirent[];
    for (const entry of entries) {
      if (files.length >= maxExportFiles) throw Object.assign(new Error("导出文件数超过上限"), { code: "EXPORT_UNSUPPORTED" });
      // 符号链接不跟随，避免索引到工作区之外的路径
      if (entry.isSymbolicLink()) continue;
      const absolute = join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(absolute);
        continue;
      }
      if (!entry.isFile()) continue;
      const path = relative(root, absolute).split(sep).join("/");
      if (path === "exportManifest.json") continue;
      const info = await stat(absolute);
      files.push({ path, bytes: info.size });
    }
  }

  await walk(root);
  return files;
}

async function fileExists(path: string) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function readArchiveShots(root: string): Promise<ExportShot[]> {
  try {
    const text = await readFile(join(root, "productionArchive.json"), "utf8");
    const archive = JSON.parse(text) as { decisions?: { shotId?: string; modelId?: string; tier?: string }[] };
    const seen = new Set<string>();
    const shots: ExportShot[] = [];
    for (const decision of archive.decisions ?? []) {
      if (!decision.shotId || seen.has(decision.shotId)) continue;
      seen.add(decision.shotId);
      shots.push({
        shotId: decision.shotId,
        order: shots.length,
        modelId: decision.modelId,
        tier: decision.tier,
        imagePath: `assets/shots/${decision.shotId}.png`,
      });
    }
    return shots;
  } catch {
    // ACT: 档案缺失或损坏不阻断读取，交由 resolveExportSource 统一返回 EXPORT_ASSET_MISSING。
    return [];
  }
}

async function missingAssets(root: string, shots: ExportShot[]): Promise<string[]> {
  const missing: string[] = [];
  for (const shot of shots) {
    if (!shot.imagePath) continue;
    if (!(await fileExists(join(root, shot.imagePath)))) missing.push(shot.shotId);
  }
  return missing;
}

/** 读取 worldState.json 的镜头卡；缺失或损坏不阻断导出。 */
async function readWorldStateShotCards(root: string): Promise<ShotCard[]> {
  try {
    const parsed = WorldStateSchema.safeParse(JSON.parse(await readFile(join(root, "worldState.json"), "utf8")));
    return parsed.success ? Object.values(parsed.data.space.shotCards) : [];
  } catch {
    return [];
  }
}

/** 导出源缺 durationMs 时用镜头卡回填；已有值不覆盖。 */
function applyShotCardDurations(shots: ExportShot[], cards: ShotCard[]): ExportShot[] {
  const byId = new Map(cards.map(card => [card.shotId, card]));
  return shots.map(shot => {
    if (typeof shot.durationMs === "number") return shot;
    const seconds = byId.get(shot.shotId)?.durationSeconds;
    if (typeof seconds !== "number" || seconds <= 0) return shot;
    return { ...shot, durationMs: Math.round(seconds * 1000) };
  });
}

/** 只校验导出镜头涉及的镜号连续与首尾帧对齐，结果写入清单但不阻断导出。 */
export function collectExportWarnings(shots: ExportShot[], cards: ShotCard[]): ExportManifestWarning[] {
  const exported = new Set(shots.map(shot => shot.shotId));
  const scoped = cards.filter(card => exported.has(card.shotId));
  const warnings: ExportManifestWarning[] = [];
  const byScene = new Map<string, ShotCard[]>();
  for (const card of scoped) {
    const list = byScene.get(card.sceneId) ?? [];
    list.push(card);
    byScene.set(card.sceneId, list);
  }
  for (const list of byScene.values()) {
    const ordered = [...list].sort((left, right) => left.shotIndex - right.shotIndex);
    for (let index = 1; index < ordered.length; index += 1) {
      const previous = ordered[index - 1];
      const current = ordered[index];
      if (current.shotIndex !== previous.shotIndex + 1) {
        warnings.push({
          code: "CONTINUITY_SHOT_INDEX_GAP",
          shotId: current.shotId,
          field: "shotIndex",
          message: `镜号不连续：上一镜 ${previous.shotIndex}，当前 ${current.shotIndex}`,
        });
      }
    }
  }
  for (const issue of checkTransitionMatch(scoped)) {
    if (issue.code !== "FIRST_LAST_FRAME_MISMATCH") continue;
    warnings.push({ code: issue.code, shotId: issue.shotId, field: issue.field, message: issue.suggestedAction });
  }
  return warnings;
}

export async function resolveExportSource(input: { directory: string; projectRef: string }): Promise<ExportSource> {
  const cards = await readWorldStateShotCards(input.directory);
  const explicitPath = join(input.directory, "exportSource.json");
  if (await fileExists(explicitPath)) {
    const parsed = JSON.parse(await readFile(explicitPath, "utf8")) as { shots?: Partial<ExportShot>[] };
    const shots = applyShotCardDurations((parsed.shots ?? [])
      .map((shot, index) => ({
        shotId: typeof shot.shotId === "string" ? shot.shotId : "",
        order: typeof shot.order === "number" ? shot.order : index,
        ...(typeof shot.durationMs === "number" ? { durationMs: shot.durationMs } : {}),
        ...(typeof shot.imagePath === "string" ? { imagePath: shot.imagePath } : {}),
        ...(typeof shot.audioPath === "string" ? { audioPath: shot.audioPath } : {}),
        ...(typeof shot.modelId === "string" ? { modelId: shot.modelId } : {}),
        ...(typeof shot.tier === "string" ? { tier: shot.tier } : {}),
      }))
      .filter(shot => shot.shotId), cards);
    if (!shots.length) {
      throw Object.assign(new Error("导出源没有可用镜头"), { code: "EXPORT_ASSET_MISSING", missingShots: [] });
    }
    return {
      projectRef: input.projectRef,
      shots,
      missing: await missingAssets(input.directory, shots),
      warnings: collectExportWarnings(shots, cards),
    };
  }

  const archiveShots = await readArchiveShots(input.directory);
  if (!archiveShots.length) {
    throw Object.assign(new Error("没有可用镜头，无法生成物料包"), { code: "EXPORT_ASSET_MISSING", missingShots: [] });
  }
  const shots = applyShotCardDurations(archiveShots, cards);
  return {
    projectRef: input.projectRef,
    shots,
    missing: await missingAssets(input.directory, shots),
    warnings: collectExportWarnings(shots, cards),
  };
}

export async function runManifestExport(input: { directory: string; projectRef: string }): Promise<ManifestExportResult> {
  const info = await stat(input.directory).catch(() => null);
  if (!info?.isDirectory()) {
    throw Object.assign(new Error("导出目录不存在"), { code: "EXPORT_ASSET_MISSING" });
  }

  const files = await collectFiles(input.directory);
  const source = await resolveExportSource(input);
  const manifest = buildExportManifest({ projectRef: input.projectRef, files, shots: source.shots, warnings: source.warnings });

  try {
    await writeAtomic(join(input.directory, "exportManifest.json"), JSON.stringify(manifest, null, 2));
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "ENOSPC") throw Object.assign(new Error("磁盘空间不足，物料包未写入"), { code: "EXPORT_DISK_FULL" });
    throw error;
  }

  return { manifestPath: "exportManifest.json", manifest };
}