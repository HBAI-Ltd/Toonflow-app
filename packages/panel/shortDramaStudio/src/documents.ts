import type { PanelFiles } from "@toonflow/panel-scaffold/runtime";
import { poolFile, projectFile, validateManifest, validatePool } from "./projects";
import { validateAssets, type AssetPool } from "./assets";
import { validateClipMedia, validateScreenshots } from "./video";
import type { Episode, Manifest, StudioModels } from "./studioTypes";

type Snapshot = Awaited<ReturnType<PanelFiles["readTextSnapshot"]>>;
type Revision = Omit<Snapshot, "text">;
const episodeFile = (id: string) => "episodes/" + id + ".json";
export class StudioConflict extends Error {
  constructor() { super("文件已被其他编辑器修改，本次未写入。请保留草稿，核对最新版本后再保存。"); }
}

function validateEpisode(item: Episode, projectId: string, id: string) {
  if (!item || item.toonflowDramaEpisode !== true || item.version !== 1 || item.id !== id || item.projectId !== projectId
    || typeof item.name !== "string" || !item.name.trim() || typeof item.content !== "string" || !item.content.trim()
    || !Array.isArray(item.assetIds) || !item.assetIds.every(Number.isSafeInteger) || typeof item.assetsReady !== "boolean"
    || (item.runStep !== undefined && !["assets", "split", "prompt"].includes(item.runStep))
    || !Array.isArray(item.clips) || new Set(item.clips.map(clip => clip?.id)).size !== item.clips.length) {
    throw new Error("剧集数据无效或不属于当前项目");
  }
  for (const clip of item.clips) {
    if (!clip || typeof clip.id !== "string" || !clip.id || typeof clip.content !== "string" || !clip.content.trim()
      || !Number.isFinite(clip.duration) || clip.duration <= 0 || typeof clip.prompt !== "string"
      || !Array.isArray(clip.promptHistory) || !clip.promptHistory.every(value => typeof value === "string")) {
      throw new Error("分镜数据无效");
    }
    if (clip.media !== undefined) validateClipMedia(clip.media);
    if (clip.refinements !== undefined && (!Array.isArray(clip.refinements) || clip.refinements.some(entry =>
      !entry || typeof entry.instruction !== "string" || typeof entry.before !== "string" || !Number.isSafeInteger(entry.createdAt)
      || (entry.result === undefined ? typeof entry.error !== "string" : typeof entry.result !== "string")))) {
      throw new Error("分镜优化记录无效");
    }
  }
}

// 每个已打开的项目持有自己的修订号。后台标签、媒体任务和手动保存均通过同一个队列提交快照。
export async function openDocuments(files: PanelFiles) {
  const revisions = new Map<string, Revision>();
  let pending = Promise.resolve();
  async function read<T>(path: string, validate: (data: T) => void): Promise<T> {
    try {
      const { text, ...snapshot } = await files.readTextSnapshot(path);
      if (revisions.has(path) && revisions.get(path)?.identity !== snapshot.identity) throw new Error("原文件已被替换，请保留草稿后重新打开项目");
      const data = JSON.parse(text);
      validate(data);
      revisions.set(path, snapshot);
      return data;
    } catch (error) {
      throw new Error("无法加载 " + path + "，" + (error instanceof Error ? error.message : "请检查文件是否完整"), { cause: error });
    }
  }
  function enqueue(action: () => Promise<void>) {
    const task = pending.then(action);
    pending = task.catch(() => {});
    return task;
  }
  async function commit(path: string, text: string) {
    const snapshot = revisions.get(path);
    if (!snapshot) throw new Error("找不到文件修订号，请重新打开项目");
    try {
      const revision = await files.writeTextSnapshot(path, text, snapshot);
      revisions.set(path, { ...snapshot, revision });
    } catch (error) {
      if ((error as { response?: { data?: { data?: { code?: string } } } })?.response?.data?.data?.code === "ESTALE") throw new StudioConflict();
      throw error;
    }
  }
  function write(path: string, value: unknown) {
    const text = JSON.stringify(value, null, 2) + "\n";
    return enqueue(() => commit(path, text));
  }

  const manifest = await read<Manifest>(projectFile, validateManifest);
  function checkPool(value: AssetPool) {
    validatePool(value, manifest.id);
    validateAssets(value);
    validateScreenshots(value.screenshots);
  }
  const pool = await read<AssetPool>(poolFile, checkPool);
  const readEpisode = (id: string) => read<Episode>(episodeFile(id), data => validateEpisode(data, manifest.id, id));
  const episodes: Episode[] = [];
  for (const id of manifest.episodes) episodes.push(await readEpisode(id));

  function saveManifest(changes: Partial<Pick<Manifest, "episodes" | "models">>) {
    // 模型选择与剧集导入都能更新清单，轮到本次提交时再合并最新值。
    return enqueue(async () => {
      const next = { ...manifest, ...changes };
      validateManifest(next);
      await commit(projectFile, JSON.stringify(next, null, 2) + "\n");
      Object.assign(manifest, changes);
    });
  }

  async function append(items: { name: string; content: string }[]) {
    if (!items.length || items.some(item => !item.name.trim() || !item.content.trim())) throw new Error("请填写剧集名称和正文");
    const added: Episode[] = [];
    for (const item of items) {
      const id = crypto.randomUUID();
      const value: Episode = {
        toonflowDramaEpisode: true, version: 1, projectId: manifest.id, id,
        name: item.name.trim(), content: item.content.trim(), assetIds: [], assetsReady: false, clips: [],
      };
      await files.writeJson(episodeFile(id), value, true);
      added.push(await readEpisode(id));
    }
    // 清单最后提交，任何一步失败均不覆盖或清理已有文件。
    await saveManifest({ episodes: [...manifest.episodes, ...added.map(item => item.id)] });
    return added;
  }

  return {
    manifest, pool, episodes, append,
    reloadEpisode(episode: Episode) {
      return enqueue(async () => {
        if (!manifest.episodes.includes(episode.id)) throw new Error("该剧集已移出项目");
        const next = await readEpisode(episode.id);
        Object.assign(episode, { error: undefined, runStep: undefined }, next);
      });
    },
    reloadPool(current: AssetPool) {
      return enqueue(async () => {
        const next = await read<AssetPool>(poolFile, checkPool);
        Object.assign(current, { extraction: undefined, maxAssetId: undefined }, next);
      });
    },
    saveModels: (models: StudioModels) => saveManifest({ models }),
    detach: (id: string) => saveManifest({ episodes: manifest.episodes.filter(value => value !== id) }),
    saveEpisode(episode: Episode) {
      if (!manifest.episodes.includes(episode.id)) throw new Error("该剧集已移出项目");
      validateEpisode(episode, manifest.id, episode.id);
      return write(episodeFile(episode.id), episode);
    },
    savePool(next: AssetPool) {
      checkPool(next);
      return write(poolFile, next);
    },
  };
}

export type Documents = Awaited<ReturnType<typeof openDocuments>>;
