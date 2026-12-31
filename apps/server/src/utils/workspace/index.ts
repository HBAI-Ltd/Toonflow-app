import type { Request } from "express";
import { lstat, mkdir, realpath, realpathAfterStat, stat } from "@toonflow/file";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import conf from "@/utils/conf";
import { getMobileLinkConfig, isMobileLinkRequest } from "@/utils/mobileLink";
import { assertAppRequest, hasAppMarker } from "@/utils/mcp/control";
import { getRuntimePlatform } from "@/lib/platform";
import { isEnabled } from "@/utils/multiTenant/mode";
import { cloudStorageRoot } from "@/utils/storage";
import { projectRegistry, projectScope, rememberProject } from "./projects";
import { isWithin } from "./files";

export { assertStorageAvailable, beginWorkspaceWrite, withWorkspaceWrite, withProjectMutation, invalidateWorkspaceUsage, projectRegistry, projectScope, workspaceIdentity } from "./projects";
export { fileTreeRevisions } from "./writeStore";

export function isLocalHostRequest(req: Request) {
  // 多租户模式下所有人都经网址访问，没有本机特权请求。
  if (isEnabled() || isMobileLinkRequest(req)) return false;
  const localAddress = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "") && req.get("x-toonflow-local-client") !== "0";
  const localHost = ["localhost", "127.0.0.1", "[::1]"].includes(req.hostname);
  return localAddress && localHost;
}

// 单机模式在应用里浏览的工作区根目录：本机磁盘时在数据目录下，使用云端文件存储时在存储里。多租户不浏览文件夹，改为从项目登记中选择项目。
export async function getWorkspaceRoot() {
  if (isEnabled()) throw Object.assign(new Error("当前账号尚未开放此功能"), { status: 403 });
  // 存储根只认挂载时的写法，不能换成解析后的真实路径。
  const dataDirectory = cloudStorageRoot() ?? await realpath(dirname(conf.path));
  const path = resolve(dataDirectory, "workspaces");
  try { await mkdir(path, { mode: 0o700 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  const info = await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink()) throw Object.assign(new Error("工作区目录必须是普通目录"), { status: 403 });
  const root = await realpath(path);
  const offset = relative(dataDirectory, root);
  if (offset === ".." || offset.startsWith(`..${sep}`) || isAbsolute(offset)) {
    throw Object.assign(new Error("只能访问当前账号的工作区"), { status: 403 });
  }
  return root;
}

// “可以管理这台服务”的请求：单机模式下是主机本机的应用页面；多租户下没有本机特权，只认登录会话里的管理员。
// 安装、启停、卸载插件等平台管理接口都用它判断，所以多租户下只有管理员能管理插件，成员只读。
export function isLocalWorkspaceRequest(req: Request) {
  if (isEnabled()) {
    const user = req.res?.locals.multiTenantUser as { role?: string } | undefined;
    if (user?.role !== "admin") return false;
    try { assertAppRequest(req); return true; } catch { return false; }
  }
  // 页面标记的要求在 hasAppMarker 一处定义；来源核对沿用本机的写法（还比较协议），所以不直接调 assertAppRequest。
  return isLocalHostRequest(req) && isSameOriginRequest(req) && hasAppMarker(req);
}

function isSameOriginRequest(req: Request) {
  const origin = req.get("origin");
  const localOrigin = `${req.protocol}://${req.get("host")}`;
  return origin === undefined ? !!req.get("referer")?.startsWith(`${localOrigin}/`) : origin === localOrigin;
}

// 图片、视频等媒体元素带不了自定义请求头：本机页面的只读请求改用浏览器自带的同源证明，其他网站无法伪造；写入仍要求请求头。
function isLocalPageRead(req: Request) {
  if (isEnabled() || !["GET", "HEAD"].includes(req.method) || !isLocalHostRequest(req)) return false;
  const site = req.get("sec-fetch-site");
  // 旧内核不发送 Sec-Fetch-Site，此时按来源地址判断。
  return site === undefined ? isSameOriginRequest(req) : site === "same-origin";
}

// ACT: 云端文件存储分阶段接入，适配完一项才加一项（路径用小写）。没有列出的会碰项目文件的能力在适配前明确拒绝，
// 避免把文件写到这台主机的本地磁盘。
const cloudReadyRoutes = new Set([...["check", "clone", "processvideo", "processmedia", "files/list", "files/read", "files/write", "files/mkdir", "files/rename", "files/remove", "files/copy",
  "files/export", "files/importimage"].map(name => `/api/workspaces/${name}`),
  ...["generate", "media/generate", "media/price", "media/tasks/status", "media/tasks/cancel"].map(name => `/api/ai/${name}`),
  // 对话：会话记录经 agent/runtime/sessionStore.ts 写进存储；定时任务不在此列。
  // ffmpeg：@toonflow/ffmpeg 经本机临时目录执行再写回存储。
  "/api/ffmpeg/execute", "/api/collab/commit",
  ...(isEnabled() ? ["processaudio", "processimage", "processvideo", "previewsubtitles"].map(name => `/api/localmodels/${name}`) : []),
  "/api/agent", ...["answer", "branch", "canvasresult", "command", "create", "get", "list", "mentionsource", "message", "queue", "queue/steer", "rename", "skills", "stop"]
    .map(name => `/api/agent/${name}`)]);
export function assertStorageReady(req: Request) {
  if (cloudStorageRoot() && !cloudReadyRoutes.has(req.baseUrl.toLowerCase())) {
    throw Object.assign(new Error("云端文件存储暂不支持此功能"), { status: 501 });
  }
}

// 禁止把插件库或其上级目录当作项目，避免通过工作区读写、复制和导出绕过插件身份。
let dataRoot: string | undefined;
async function assertSeparateWorkspace(directory: string) {
  dataRoot ??= cloudStorageRoot() ?? await realpath(dirname(conf.path));
  for (const root of [resolve(dataRoot, "pluginDB"), resolve(dataRoot, "multiTenant", "pluginDB")]) {
    if (isWithin(root, directory) || isWithin(directory, root)) {
      throw Object.assign(new Error("工作目录不能与插件数据目录重叠，请选择其他文件夹"), { status: 403 });
    }
  }
}

// 多租户下客户端手里的“目录”就是项目编号：服务端按登记核对归属后才换成实际位置，绝对路径不出现在接口里。
async function resolveProject(req: Request, reference: string) {
  assertStorageReady(req);
  const project = await projectRegistry().find(req, reference);
  const directory = project.directory;
  const info = await lstat(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  // 登记存在但文件夹不在时不自动补建，避免存储位置配错后把已有项目当成空项目继续写入。
  if (!info) throw Object.assign(new Error("项目不存在或已删除"), { status: 404 });
  if (!info.isDirectory() || info.isSymbolicLink()) throw Object.assign(new Error("工作区目录必须是普通目录"), { status: 403 });
  // 生成任务拿到的是 realpath 之后的路径，两种写法都记下。
  const actual = await realpathAfterStat(directory);
  await assertSeparateWorkspace(actual);
  for (const path of new Set([directory, actual])) rememberProject(path, project.id, project.ownerUserId);
  if (req.res) req.res.locals.multiTenantProject = project;
  return directory;
}


// 返回给客户端的工作区信息：多租户下是项目编号与名称，单机模式是规范化后的目录。
export function clientWorkspace(req: Request, directory: string): { directory: string; name?: string; shared?: boolean } {
  const project = req.res?.locals.multiTenantProject as { id: string; name: string; shared: boolean } | undefined;
  return project && projectScope(directory) === project.id ? { directory: project.id, name: project.name, shared: project.shared } : { directory };
}

export async function resolveWorkspace(req: Request, path: string) {
  if (isEnabled()) return resolveProject(req, path);
  if (!isAbsolute(path)) throw Object.assign(new Error("工作目录必须是绝对路径"), { status: 400 });
  const directory = await realpath(path).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT" || err.code === "ENOTDIR") throw Object.assign(new Error("工作目录不存在，请重新选择文件夹"), { status: 404 });
    throw err;
  });
  if (!(await stat(directory)).isDirectory()) throw Object.assign(new Error("工作目录不是文件夹，请重新选择"), { status: 404 });
  await assertSeparateWorkspace(directory);
  if (getRuntimePlatform().desktop) {
    // 桌面程序目录会被更新替换且可能只读：macOS 为 .app（bun 位于 Contents/MacOS），其他系统为 bin 的上一级。
    const appRoot = await realpath(resolve(process.execPath, process.platform === "darwin" ? "../../.." : "../.."));
    const offset = relative(appRoot, directory);
    if (offset !== ".." && !offset.startsWith(`..${sep}`) && !isAbsolute(offset)) {
      throw Object.assign(new Error("不能使用应用安装目录作为工作目录，请选择其他文件夹"), { status: 400 });
    }
  }
  const storageRoot = cloudStorageRoot();
  if (storageRoot) {
    // 使用云端文件存储时项目只在存储里：本机文件夹不再是工作目录，没接上存储的能力明确拒绝。
    const offset = relative(resolve(storageRoot, "workspaces"), directory);
    if (offset === ".." || offset.startsWith(`..${sep}`) || isAbsolute(offset)) {
      throw Object.assign(new Error("已改用云端文件存储，请重新选择工作目录"), { status: 403 });
    }
    assertStorageReady(req);
    // ACT: 本机宿主只认本机页面，设备互联和远程连接还没有接到云端存储上；服务器部署沿用“只能使用服务器工作区”的规则。
    if (!getRuntimePlatform().local || isLocalWorkspaceRequest(req) || isLocalPageRead(req)) return directory;
    throw Object.assign(new Error("云端文件存储暂不支持此功能"), { status: 501 });
  }
  if (getRuntimePlatform().local && (isLocalWorkspaceRequest(req) || isLocalPageRead(req))) return directory;

  if (isMobileLinkRequest(req) && !getRuntimePlatform().mobile) {
    for (const root of getMobileLinkConfig().directories) {
      const offset = relative(root, directory);
      if (offset !== ".." && !offset.startsWith(`..${sep}`) && !isAbsolute(offset)) return directory;
    }
  }

  const root = await realpath(resolve(dirname(conf.path), "workspaces")).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return null;
    throw err;
  });
  if (root) {
    const offset = relative(root, directory);
    if (offset !== ".." && !offset.startsWith(`..${sep}`) && !isAbsolute(offset)) return directory;
  }
  throw Object.assign(new Error("服务器部署只能使用服务器工作区"), { status: 403 });
}
