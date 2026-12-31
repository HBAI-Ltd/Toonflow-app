import type { PanelDirectory, PanelFiles } from "@toonflow/panel-scaffold/runtime";
import type { Manifest } from "./studioTypes";

export type DramaProject = {
  name: string;
  directory: string;
  directoryLabel: string;
};

export const projectFile = "shortDrama.json";
export const poolFile = "assetPool.json";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isProject(value: unknown): value is DramaProject {
  return isRecord(value) && typeof value.name === "string" && !!value.name.trim()
    && typeof value.directory === "string" && !!value.directory
    && typeof value.directoryLabel === "string" && !!value.directoryLabel;
}

export function readProjects(data: Record<string, unknown>): DramaProject[] {
  const { projects } = data;
  if (projects === undefined) return [];
  if (!Array.isArray(projects) || !projects.every(isProject)) {
    throw new Error("短剧项目列表格式有误，已停止读写");
  }
  return projects;
}

function projectEntry(workspace: PanelDirectory, name: string): DramaProject {
  return { name, directory: workspace.directory, directoryLabel: workspace.directoryLabel };
}

export async function createProjectFiles(workspace: PanelDirectory, name: string) {
  const { files } = workspace;
  if (!name.trim()) throw new Error("请填写项目名称");
  const { entries } = await files.list();
  if (entries.some(entry => entry.name.toLowerCase() === projectFile.toLowerCase())) {
    throw new Error("该目录已有 shortDrama.json，请重新选择该目录打开项目，或选择其他目录新建");
  }
  if (entries.some(entry => entry.name === poolFile)) throw new Error("该目录已有 assetPool.json，请选择其他文件夹");
  // 资源分类目录由首次写入对应素材时创建。
  for (const path of ["episodes", "assets"]) {
    const entry = entries.find(item => item.name === path);
    if (entry?.type === "file") throw new Error(`目录中已有同名文件 ${path}，无法创建文件夹`);
    if (!entry) await files.mkdir(path);
  }
  const id = crypto.randomUUID();
  const project: Manifest = {
    toonflowShortDrama: true, version: 1, id, name: name.trim(), createdAt: Date.now(),
    styleId: null, instruction: "", models: {}, episodes: [],
  };
  const pool = {
    toonflowShortDramaAssets: true, version: 1, projectId: id,
    characters: [], scenes: [], props: [], screenshots: [], imageHistory: [],
  };
  // 项目清单最后落盘。两份文件都只允许新建，避免并发创建时覆盖其他项目。
  await files.writeJson(poolFile, pool, true);
  try {
    await files.writeJson(projectFile, project, true);
  } catch (cause) {
    throw new Error("已写入资产池，但未能确认项目清单保存成功。请检查目录中的 shortDrama.json 和 assetPool.json", { cause });
  }
  return projectEntry(workspace, project.name);
}

async function readProjectFile(files: PanelFiles, path: string) {
  try {
    return await files.readJson(path);
  } catch (cause) {
    throw new Error(`无法读取 ${path}，请检查项目文件是否完整及目录访问权限`, { cause });
  }
}

export function validateManifest(project: unknown): asserts project is Manifest {
  if (!isRecord(project) || project.toonflowShortDrama !== true || project.version !== 1
    || typeof project.id !== "string" || !project.id.trim() || typeof project.name !== "string" || !project.name.trim()
    || !Number.isSafeInteger(project.createdAt) || (project.styleId !== null && typeof project.styleId !== "string")
    || typeof project.instruction !== "string" || !isRecord(project.models)
    || !Array.isArray(project.episodes) || new Set(project.episodes).size !== project.episodes.length
    || !project.episodes.every(id => typeof id === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))) {
    throw new Error("shortDrama.json 不是有效的短剧项目清单");
  }
  for (const [key, value] of Object.entries(project.models)) {
    if (value === undefined) continue;
    if (["text", "prompt", "image", "video"].includes(key)) {
      if (isRecord(value) && typeof value.providerId === "string" && value.providerId.trim()
        && typeof value.modelId === "string" && value.modelId.trim()
        && (value.thinkingLevel === undefined || (key === "prompt" && typeof value.thinkingLevel === "string" && value.thinkingLevel.trim()))) continue;
    } else if (typeof value === "string") continue;
    throw new Error("短剧项目的模型配置格式有误");
  }
}

export function validatePool(pool: unknown, projectId: string) {
  if (!isRecord(pool) || pool.toonflowShortDramaAssets !== true || pool.version !== 1 || pool.projectId !== projectId
    || !["characters", "scenes", "props", "screenshots", "imageHistory"].every(key => Array.isArray(pool[key]))) {
    throw new Error("assetPool.json 格式有误或不属于当前短剧项目");
  }
}

export async function loadProject(workspace: PanelDirectory) {
  const project = await readProjectFile(workspace.files, projectFile);
  validateManifest(project);
  validatePool(await readProjectFile(workspace.files, poolFile), project.id);
  return projectEntry(workspace, project.name);
}
