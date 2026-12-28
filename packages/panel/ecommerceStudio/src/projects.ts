import type { PanelDirectory, PanelProjectCardProps } from "@toonflow/panel-scaffold/runtime";

export type CommerceProject = PanelProjectCardProps["project"];
export const projectFile = "ecommerce.json";

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isProject(value: unknown): value is CommerceProject {
  return isRecord(value) && typeof value.name === "string" && !!value.name.trim()
    && typeof value.directory === "string" && !!value.directory.trim()
    && typeof value.directoryLabel === "string" && !!value.directoryLabel.trim();
}

export function readProjects(data: Record<string, unknown>): CommerceProject[] {
  const { projects } = data;
  if (projects === undefined) return [];
  if (!Array.isArray(projects) || !projects.every(isProject)) throw new Error("电商项目列表格式有误，已停止读写");
  return projects;
}

function projectEntry(workspace: PanelDirectory, name: string): CommerceProject {
  return { name, directory: workspace.directory, directoryLabel: workspace.directoryLabel };
}

export async function createProjectFile(workspace: PanelDirectory) {
  const { directory, directoryLabel, files } = workspace;
  // 多租户使用登记名称，单网页版使用授权目录名，本地路径兼容两种分隔符。
  const name = directoryLabel !== directory ? directoryLabel : directory.split(/[\\/]/).filter(Boolean).at(-1) || directory;
  if (!name.trim()) throw new Error("无法获取文件夹名称，请重新选择文件夹");
  await files.writeJson(projectFile, {
    toonflowEcommerce: true, version: 1, id: crypto.randomUUID(), name, createdAt: Date.now(),
  }, true);
  return projectEntry(workspace, name);
}

export async function loadProject(workspace: PanelDirectory) {
  let data: unknown;
  try {
    data = await workspace.files.readJson(projectFile);
  } catch (cause) {
    throw new Error("无法读取 ecommerce.json，请检查电商项目文件夹和访问权限", { cause });
  }
  if (!isRecord(data) || data.toonflowEcommerce !== true || data.version !== 1
    || typeof data.id !== "string" || !data.id.trim() || typeof data.name !== "string" || !data.name.trim()
    || !Number.isSafeInteger(data.createdAt)) {
    throw new Error("ecommerce.json 不是有效的电商项目清单");
  }
  return projectEntry(workspace, data.name);
}
