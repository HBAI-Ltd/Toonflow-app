import type { PanelContext, PanelDirectory, PanelFiles, PanelModelChoice } from "@toonflow/panel-scaffold/runtime";
import type { ShotInput, VideoTask, VideoVersion } from "./generation";

type Database = PanelContext["db"];
export type Project = { name: string; directory: string; directoryLabel: string };
export type Shot = ShotInput & {
  id: string;
  index: number;
  prompt: string;
  targetDuration?: number;
  pending?: VideoTask;
  versions: VideoVersion[];
  selectedPath?: string;
};
export type Manifest = {
  toonflowVideoRemake: true;
  version: 1;
  name: string;
  source: string;
  sourceVideoOffset: number;
  duration: number;
  width: number;
  height: number;
  shots: Shot[];
  textModel?: PanelModelChoice;
  videoModel?: PanelModelChoice;
};

export const maxProjectNameLength = 80;
export const projectFile = "videoRemake.json";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function validText(value: unknown): value is string {
  return typeof value === "string" && !!value.trim();
}

function validName(value: unknown) {
  return validText(value) && value === value.trim() && value.length <= maxProjectNameLength && !/[\u0000-\u001f\u007f]/.test(value);
}

function validProject(project: unknown): project is Project {
  return !!project && typeof project === "object" && "name" in project && validName(project.name)
    && "directory" in project && validText(project.directory) && "directoryLabel" in project && validText(project.directoryLabel);
}

// 每次调用都返回自己的保存结果，前次失败不会阻止后续显式保存。
function createQueue() {
  let pending = Promise.resolve();
  return function enqueue<T>(action: () => Promise<T>) {
    const result = pending.then(action);
    pending = result.then(() => {}, () => {});
    return result;
  };
}

// 同一面板里将索引的读取、合并和写入一起排队，跨窗口冲突由宿主按修订号检测。
const queueIndex = createQueue();

function projectList(db: Database, update?: (projects: Project[]) => Project[]) {
  return queueIndex(async () => {
    const data = await db.read();
    const { projects = [] } = data;
    if (!Array.isArray(projects) || !projects.every(validProject)) throw new Error("视频复刻项目列表格式有误，已停止读写");
    if (!update) return projects;
    const next = update(projects);
    await db.write({ ...data, projects: next });
    return next;
  });
}

export function readProjects(db: Database) {
  return projectList(db);
}

export async function rememberProject(db: Database, project: Project) {
  if (!validProject(project)) throw new Error("项目名称或工作目录无效");
  const { name, directory, directoryLabel } = project;
  return projectList(db, projects => [{ name, directory, directoryLabel }, ...projects.filter(item => item.directory !== directory)]);
}

export async function forgetProject(db: Database, directory: string) {
  if (!validText(directory)) throw new Error("请选择要移出的项目");
  return projectList(db, projects => projects.filter(item => item.directory !== directory));
}

function validModel(model: PanelModelChoice) {
  return model && validText(model.providerId) && validText(model.modelId)
    && [model.thinkingLevel, model.size, model.ratio].every(value => value === undefined || validText(value));
}

function validTask(task: VideoTask) {
  return task && validText(task.taskId) && uuid.test(task.taskId) && validText(task.model) && validText(task.prompt) && task.prompt.length <= 100000
    && Number.isSafeInteger(task.createdAt) && task.createdAt > 0
    && Number.isFinite(task.duration) && task.duration > 0 && task.duration <= 3600
    && [task.resolution, task.ratio, task.reference].every(value => value === undefined || validText(value));
}

function validSamples(shot: Shot) {
  const { samples } = shot;
  if (!Array.isArray(samples) || !samples.length || samples.length > 3) return false;
  const first = samples[0]?.path;
  if (!validText(first)) return false;
  const folder = first.split("/")[1];
  return uuid.test(folder) && samples.every((sample, index) => sample && Number.isFinite(sample.time)
    && sample.time >= shot.start && sample.time < shot.end && (!index || sample.time > samples[index - 1].time)
    && sample.path === `assets/${folder}/scene${shot.index}Frame${index + 1}.jpg`)
    && samples.some(sample => sample.path === shot.image);
}

function validateManifest(data: Manifest) {
  if (!data || data.toonflowVideoRemake !== true || data.version !== 1 || !validName(data.name) || !Array.isArray(data.shots)
    || !Number.isFinite(data.sourceVideoOffset) || data.sourceVideoOffset < 0
    || (data.textModel !== undefined && !validModel(data.textModel)) || (data.videoModel !== undefined && !validModel(data.videoModel))) {
    throw new Error("videoRemake.json 不是有效的视频复刻项目清单");
  }
  if (data.source !== "") {
    const match = typeof data.source === "string" && /^assets\/source\/([\da-f-]+)\.[a-z0-9]+$/i.exec(data.source);
    if (!match || !uuid.test(match[1])) throw new Error("项目原视频路径无效");
  }
  // 上传和分析分别保存，允许重新打开尚未分析的原视频。
  if (!data.shots.length && data.duration === 0 && data.width === 0 && data.height === 0) return;
  if (!data.source || !Number.isFinite(data.duration) || data.duration <= 0
    || !Number.isSafeInteger(data.width) || data.width <= 0 || !Number.isSafeInteger(data.height) || data.height <= 0) {
    throw new Error("项目原视频时长或尺寸无效");
  }
  const ids = new Set<string>();
  let previousEnd = 0;
  for (const [index, shot] of data.shots.entries()) {
    if (!shot || !validText(shot.id) || !uuid.test(shot.id) || ids.has(shot.id) || shot.index !== index + 1
      || !Number.isFinite(shot.start) || !Number.isFinite(shot.end) || shot.start < previousEnd || shot.end <= shot.start
      || shot.end > data.duration || !validSamples(shot) || typeof shot.prompt !== "string" || shot.prompt.length > 100000
      || (shot.targetDuration !== undefined && (!Number.isSafeInteger(shot.targetDuration) || shot.targetDuration < 1 || shot.targetDuration > 3600))) {
      throw new Error(`第 ${index + 1} 个分镜的时间、参考帧或提示词无效`);
    }
    if ((shot.pending !== undefined && !validTask(shot.pending)) || !Array.isArray(shot.versions)
      || !shot.versions.every(item => validTask(item) && validText(item.path) && /^assets\/videos\/[\w-]+\.[a-z0-9]+$/i.test(item.path))
      || (shot.selectedPath !== undefined && !shot.versions.some(item => item.path === shot.selectedPath))) {
      throw new Error(`第 ${index + 1} 个分镜的视频生成记录无效`);
    }
    ids.add(shot.id);
    previousEnd = shot.end;
  }
}

function projectEntry(workspace: PanelDirectory, name: string): Project {
  return { name, directory: workspace.directory, directoryLabel: workspace.directoryLabel };
}

export async function createProject(workspace: PanelDirectory, name: string): Promise<Project> {
  if (!validText(name)) throw new Error("请填写项目名称");
  const title = name.trim();
  if (!validName(title)) throw new Error(`项目名称最多 ${maxProjectNameLength} 个字符，不能包含换行或控制字符`);
  const { entries } = await workspace.files.list();
  if (entries.some(entry => entry.name.toLowerCase() === projectFile.toLowerCase())) {
    throw new Error("该目录已有 videoRemake.json，请重新选择该目录打开项目，或选择其他目录新建");
  }
  if (entries.some(entry => entry.name.toLowerCase() === "assets" && entry.type === "file")) {
    throw new Error("目录中已有名为 assets 的文件，无法存放视频素材");
  }
  const manifest: Manifest = { toonflowVideoRemake: true, version: 1, name: title, source: "", sourceVideoOffset: 0, duration: 0, width: 0, height: 0, shots: [] };
  await workspace.files.writeJson(projectFile, manifest, true);
  return projectEntry(workspace, title);
}

export async function readProject(workspace: PanelDirectory): Promise<Project> {
  const { manifest } = await openDocument(workspace.files);
  return projectEntry(workspace, manifest.name);
}

export async function openDocument(files: PanelFiles) {
  const snapshot = await files.readTextSnapshot(projectFile);
  let manifest: Manifest;
  try { manifest = JSON.parse(snapshot.text); }
  catch (cause) { throw new Error("无法解析 videoRemake.json，请检查项目清单是否完整", { cause }); }
  validateManifest(manifest);
  const enqueue = createQueue();
  const current = { revision: snapshot.revision, identity: snapshot.identity, encoding: snapshot.encoding };
  async function save(value: Manifest) {
    validateManifest(value);
    // 在入队前固定响应式对象的内容，提交时使用前一次成功保存返回的修订号。
    const text = JSON.stringify(value, null, 2) + "\n";
    await enqueue(async () => {
      current.revision = await files.writeTextSnapshot(projectFile, text, current);
    });
  }
  return { manifest, save };
}
