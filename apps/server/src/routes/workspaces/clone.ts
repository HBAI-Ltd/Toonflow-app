import { Router } from "express";
import { lstat, mkdir, realpath, rm } from "@toonflow/file";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import { t, translateError, translateMessage } from "@/lib/i18n";

const inputSchema = z.strictObject({
  directory: z.string().max(4096).optional(),
  url: z.string().min(1).max(16384),
  name: z.string().trim().min(1).max(200),
});

export default Router().post("/", validateFields(inputSchema.shape), async (req, res) => {
  u.mcpControl.assertAppRequest(req);
  const input = inputSchema.parse(req.body);
  // 多租户下克隆直接生成一个新项目，不需要选择上级目录；单机模式仍克隆到所选目录内。
  const projectId = u.multiTenant.isEnabled() ? randomUUID() : undefined;
  if (projectId) {
    u.workspace.assertStorageReady(req);
    u.workspace.projectRegistry().assertRequest(req);
    await u.workspace.assertStorageAvailable(req);
  }
  else if (!input.directory) throw Object.assign(new Error("工作目录必须是绝对路径"), { status: 400 });
  const parent = projectId ? u.multiTenant.projectsRoot() : await u.workspace.resolveWorkspace(req, input.directory!);
  const controller = new AbortController();
  const close = () => { if (!res.writableFinished) controller.abort(new Error("项目克隆已取消")); };
  res.once("close", close);
  req.once("aborted", close);
  req.socket.once("close", close);
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(300000)]);
  let directory: string | undefined;
  let created: Awaited<ReturnType<typeof lstat>> | undefined;
  let release: (() => void) | undefined;
  let finishWrite: Awaited<ReturnType<typeof u.workspace.beginWorkspaceWrite>>;
  let registered = false;
  try {
    // ACT: 复用内存 ZIP 校验，压缩包和解压内容各限 512 MB、2 万条目；更大项目需改为流式暂存与解压。
    const maxBytes = 512 * 1024 * 1024;
    const bytes = await u.workspaceDownload.downloadPublicFile(input.url, { signal, maxBytes, label: "项目包", httpsOnly: true });
    signal.throwIfAborted();
    const files = u.pluginInstall.skillZip(bytes, { maxBytes, maxEntries: 20000 });
    const paths = [...files.keys()];
    const hasCanvas = paths.some(path => {
      const content = files.get(path)!;
      // ACT: 只解析非素材目录内不超过 20 MB 的画布候选；包内所有文件仍原样保存，避免为识别项目解析超大 JSON。
      if (path.split("/").some(part => part.toLowerCase() === "assets") || !/\.json$/i.test(path) || content.byteLength > 20 * 1024 * 1024) return false;
      try {
        const canvas = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(content));
        if (canvas?.toonflowCanvas !== true || !Array.isArray(canvas.nodes) || !Array.isArray(canvas.edges) || !canvas.viewport
          || ![canvas.viewport.x, canvas.viewport.y, canvas.viewport.zoom].every(Number.isFinite) || canvas.viewport.zoom <= 0) return false;
        const nodeIds = new Set<string>();
        for (const node of canvas.nodes) {
          if (!node || typeof node.id !== "string" || !node.id || nodeIds.has(node.id)) return false;
          nodeIds.add(node.id);
        }
        return canvas.edges.every((edge: { source?: unknown; target?: unknown }) => edge
          && typeof edge.source === "string" && typeof edge.target === "string" && nodeIds.has(edge.source) && nodeIds.has(edge.target));
      } catch { return false; }
    });
    if (!hasCanvas) throw Object.assign(new Error("项目包必须包含有效的 Toonflow 画布 JSON 文件"), { status: 400 });
    signal.throwIfAborted();
    let name = input.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/, "").slice(0, 80);
    if (!name || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) name = "Toonflow";
    if (projectId) {
      // 按解压后的实际总字节数核对一次，写入期间不重复计算尚未登记的目录。
      const total = paths.reduce((sum, path) => sum + files.get(path)!.byteLength, 0);
      finishWrite = await u.workspace.beginWorkspaceWrite({ bytes: total });
      // 多租户：在本人名下建「账号编号/项目名」文件夹，名称被占用时自动加编号。
      const folder = await u.workspace.projectRegistry().prepareFolder(req, name);
      directory = folder.directory;
      name = folder.name;
    } else {
      // 不用 mkdtemp：它不经文件存储，云端存储下会建到本机磁盘上。不递归的 mkdir 在目录已存在时报错，不会占用别人的目录。
      directory = join(parent, `${name}-${randomUUID().slice(0, 8)}`);
      await mkdir(directory, { mode: 0o700 });
    }
    created = await lstat(directory);
    if (!u.workspaceFile.isWithin(parent, await realpath(directory))) throw new Error("项目下载目录超出所选位置");
    release = u.workspaceFile.lockWorkspaceFiles([directory]);
    for (const [path, content] of files) {
      signal.throwIfAborted();
      const candidate = await u.workspaceFile.resolveWorkspacePath(directory, path, true);
      await mkdir(dirname(candidate.path), { recursive: true });
      const target = await u.workspaceFile.resolveWorkspacePath(directory, path);
      await u.workspaceFile.writeWorkspaceFile(target.path, content, true);
    }
    signal.throwIfAborted();
    if (projectId) {
      // 文件全部写入后才登记，失败时不会留下指向半成品的项目。
      const project = await u.workspace.projectRegistry().register(req, projectId, name, finishWrite?.verify);
      registered = true;
      res.json(success({ directory: project.id, name: project.name }));
    } else res.json(success({ directory }));
  } catch (error) {
    if (directory && created && !registered) {
      try {
        const current = await lstat(directory);
        const actual = await realpath(directory);
        if (current.isSymbolicLink() || current.ino !== created.ino || current.dev !== created.dev
          || actual !== directory || !u.workspaceFile.isWithin(parent, actual) || directory === parent) throw new Error("项目目录已变更，未自动删除");
        await rm(directory, { recursive: true });
      } catch (cleanupError) {
        throw new Error(t`项目克隆失败，未能清理下载目录 ${directory}：${cleanupError instanceof Error ? translateError(cleanupError) : translateMessage("请检查目录权限")}`, { cause: error });
      }
    }
    if (signal.aborted && !controller.signal.aborted) throw Object.assign(new Error("项目克隆超时（5 分钟），请检查网络后重试", { cause: error }), { status: 504 });
    throw error;
  } finally {
    release?.();
    res.off("close", close);
    req.off("aborted", close);
    req.socket.off("close", close);
    await finishWrite?.(registered);
  }
});
