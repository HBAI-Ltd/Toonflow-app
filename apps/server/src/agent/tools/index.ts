import { t, translateMessage } from "@/lib/i18n";
import { recordToolIssue } from "@/utils/plugins/diagnostics";
import { listMediaModels, generateMedia } from "@/utils/media/generation";
import { createWorkspaceFfmpeg, executeWorkspaceFfmpeg } from "@/utils/ffmpeg";
import { createBrowserContext } from "@/utils/browser";
import { createSandboxContext } from "@toonflow/tool-sandbox/host";
import { canvasSchemas, isNodeToolAllowed, nodeToolPermissionsSchema } from "@toonflow/tool-canvas/runtime";
import { getRuntimePlatform } from "@/lib/platform";
import { importImage } from "@/utils/workspace/chatImages";
import { basename, dirname, join, relative, resolve } from "node:path";
import { tmpdir } from "node:os";
import { access, constants, copyFile, createReadStream, isStoragePath, mkdir, mkdtemp, open, readFile, readdir, rm, stat, withFileAccess, writeFile } from "@toonflow/file";
import {
  defineTool, createReadToolDefinition, createWriteToolDefinition, createEditToolDefinition, createLsToolDefinition,
  detectSupportedImageMimeTypeFromFile, type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { CanvasContext, QuestionContext, ToolContext, ToolFiles, MediaGenerationRequest } from "@toonflow/tools-scaffold/runtime";
import { asrRequestSchema } from "@toonflow/tools-scaffold/runtime";
import { unavailablePluginDB } from "@toonflow/plugin-server/pluginDB";
import conf from "@/utils/conf";
import { isWithin, resolveWorkspacePath, writeProjectFile, renameWorkspaceFile, removeWorkspaceFile, lockWorkspaceFiles, protectWorkspaceRoot, protectCanvasOverwrite, workspaceRelativePath } from "@/utils/workspace/files";
import { projectScope, withProjectMutation, withWorkspaceWrite, invalidateWorkspaceUsage } from "@/utils/workspace/projects";
import { listTools, loadTool, validateToolConfig } from "@/utils/plugins/tools";
import { listNodeServerTools, loadNodeServerTool } from "@/utils/plugins/nodes";
import { createPluginModelContext } from "@/utils/plugins/modelContext";
import { createSkillContext } from "@/agent/skills";
import { createAssetContext } from "@/agent/assets";
import { readDocument } from "@/utils/documents";
import { createMcpAgentTools } from "@/utils/mcp/servers";
import { createPluginMarketTools } from "./pluginMarket";
import { currentIdentity } from "@/utils/multiTenant/context";
import { isEnabled as isMultiTenantEnabled } from "@/utils/multiTenant/mode";
import { requireDirectModelAccess } from "@/utils/ai/platformModels";
import * as mediaTasks from "@/utils/media/tasks";

export function createAgentToolContext(cwd: string, config: Record<string, unknown> = {}, canvas?: CanvasContext, question?: QuestionContext, workspaceAvailable = true): ToolContext {
  const actor = currentIdentity();
  const sourceCanvas = canvas;
  if (sourceCanvas) {
    canvas = {
      get id() { return sourceCanvas.id; },
      get tools() { return sourceCanvas.tools; },
      getNodeLabel: sourceCanvas.getNodeLabel?.bind(sourceCanvas),
      call(request, signal) {
        if (request.name === "nodeTools") {
          const { name } = canvasSchemas.nodeTools.parse(request.args);
          // 节点函数的开关保存在单机设置里；多租户下开关在各账号的个人偏好里，由执行画布工具的前端（useCanvasTools）按它拦截，这里不读单机设置、按默认规则处理。
          const permissions = nodeToolPermissionsSchema.parse(isMultiTenantEnabled() ? {} : conf.get("settings", {}).agentNodeTools ?? {});
          if (!isNodeToolAllowed(name, permissions)) {
            throw new Error(t`Agent 已禁用节点函数 ${name}，请在顶部节点工具控制中开启后再调用`);
          }
        }
        return sourceCanvas.call(request, signal);
      },
    };
  }
  const skillsDirectory = join(dirname(conf.path), "skills");
  const requireWorkspace = () => { if (!workspaceAvailable) throw new Error("此对话未提供工作目录，无法使用文件或媒体操作"); };
  async function generate(mediaType: "image" | "video" | "audio", request: MediaGenerationRequest, signal?: AbortSignal) {
    requireWorkspace();
    signal?.throwIfAborted();
    if (!isMultiTenantEnabled()) return generateMedia(cwd, mediaType, request, signal);
    if (!actor) throw Object.assign(new Error("请先登录 Toonflow"), { status: 401 });
    const taskId = crypto.randomUUID();
    await mediaTasks.start(cwd, taskId, mediaType, request, {}, actor);
    return mediaTasks.wait(cwd, taskId, actor, signal);
  }
  const resolvePath = async (path: string, readOnly = false) => {
    requireWorkspace();
    const absolute = resolve(cwd, path);
    const root = readOnly && isWithin(skillsDirectory, absolute) ? skillsDirectory : cwd;
    return (await resolveWorkspacePath(root, relative(root, absolute), true)).path;
  };
  const withWritePaths = async (paths: string[], operation: (targets: string[]) => Promise<void>) => {
    const targets = await Promise.all(paths.map(path => resolvePath(path)));
    const release = lockWorkspaceFiles(targets);
    try { await operation(targets); }
    finally { release(); }
  };
  const files: ToolFiles = {
    importImage: url => { requireWorkspace(); return importImage(cwd, url); },
    readFile: async (path, readOnly = false, options) => {
      options?.signal?.throwIfAborted();
      const target = await resolvePath(path, readOnly);
      if (options?.maxBytes === undefined) return readFile(target, { signal: options?.signal });
      if (!Number.isSafeInteger(options.maxBytes) || options.maxBytes < 0) throw new Error("文件读取上限无效");
      const chunks: Buffer[] = [];
      let size = 0;
      // ACT: 多读一字节判断超限，避免 stat 后文件增长导致整个大文件进入内存。
      for await (const chunk of createReadStream(target, { end: options.maxBytes, signal: options.signal })) {
        const content = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += content.byteLength;
        if (size > options.maxBytes) throw Object.assign(new Error("文件超过读取大小上限"), { code: "EFBIG" });
        chunks.push(content);
      }
      return Buffer.concat(chunks, size);
    },
    access: async (path, readOnly = false) => access(await resolvePath(path, readOnly)),
    stat: async (path, readOnly = false) => stat(await resolvePath(path, readOnly)),
    readdir: async (path, readOnly = false, signal) => readdir(await resolvePath(path, readOnly), { signal }),
    detectImageMimeType: async (path, readOnly = false) => {
      const target = await resolvePath(path, readOnly);
      return withFileAccess([target], "read", async () => {
        if (!isStoragePath(target)) return detectSupportedImageMimeTypeFromFile(target);
        // SDK 只看文件头 4100 字节、只认本机文件：存储里的文件取出文件头写成本机临时文件再判断。
        const handle = await open(target, "r");
        const header = Buffer.alloc(4100);
        let bytesRead: number;
        try { ({ bytesRead } = await handle.read(header, 0, header.length, 0)); }
        finally { await handle.close(); }
        const directory = await mkdtemp(join(tmpdir(), "toonflowImage"));
        try {
          await writeFile(join(directory, "header"), header.subarray(0, bytesRead));
          return await detectSupportedImageMimeTypeFromFile(join(directory, "header"));
        } finally { await rm(directory, { recursive: true, force: true }); }
      });
    },
    writeFile: (path, content, exclusive = false) => withWritePaths([path], async ([target]) => {
      await writeProjectFile(target, content, exclusive, actor?.id, cwd);
    }),
    mkdir: async (path, recursive = false) => {
      const target = await resolvePath(path);
      // ACT: 递归创建已有目录无需修改，锁父目录会与 Agent 自己持有的会话文件锁冲突。
      if (recursive && (await stat(target).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      }))?.isDirectory()) return;
      const release = lockWorkspaceFiles([target]);
      try { await withProjectMutation(projectScope(cwd), async () => { await mkdir(target, { recursive }); }, actor?.id, { target }); }
      finally { release(); }
    },
    rename: (path, target) => withWritePaths([path, target], async ([source, destination]) => {
      protectWorkspaceRoot(cwd, source);
      protectWorkspaceRoot(cwd, destination);
      await withProjectMutation(projectScope(cwd), () => renameWorkspaceFile(source, resolve(dirname(destination), basename(resolve(cwd, target)))), actor?.id, { source, target: destination });
    }),
    remove: (path, recursive = false) => withWritePaths([path], async ([target]) => {
      protectWorkspaceRoot(cwd, target);
      await withProjectMutation(projectScope(cwd), () => removeWorkspaceFile(cwd, target, recursive), actor?.id, { source: target });
      invalidateWorkspaceUsage();
    }),
    copyFile: (path, target, exclusive = false) => withWritePaths([path, target], async ([source, destination]) => {
      await withWorkspaceWrite({ directory: cwd, source, replace: destination }, async () => {
        await protectCanvasOverwrite(cwd, destination, exclusive);
        await copyFile(source, destination, exclusive ? constants.COPYFILE_EXCL : 0);
      }, actor?.id);
    }),
  };
  return {
    cwd, config, files, resolvePath, writeFile: files.writeFile, canvas, question, requireDirectModelAccess,
    db: unavailablePluginDB,
    model: createPluginModelContext(),
    // 多租户只允许成员主动提及素材，工具不能自行遍历或修改素材库，也不能操作主机浏览器。
    skills: workspaceAvailable ? createSkillContext(cwd) : undefined,
    assets: workspaceAvailable && !isMultiTenantEnabled() ? createAssetContext(cwd) : undefined,
    browser: isMultiTenantEnabled() ? undefined : createBrowserContext(cwd),
    // ACT: OHOS 使用禁用 WASM 的嵌入式 Node，无法启动当前沙盒子进程。
    sandbox: workspaceAvailable && getRuntimePlatform().os !== "ohos" ? createSandboxContext({ files, resolvePath }) : undefined,
    asr: {
      async transcribe(path, options = {}) {
        requireWorkspace();
        options.signal?.throwIfAborted();
        if (!canvas) throw new Error("当前对话未连接画布，无法使用浏览器语音识别");
        const source = await resolvePath(path);
        const args = asrRequestSchema.parse({ path: workspaceRelativePath(cwd, source), lang: options.lang });
        options.signal?.throwIfAborted();
        const result = await canvas.call({ name: "transcribeAudio", args }, options.signal);
        if (typeof result !== "string") throw new Error("语音识别返回了无效的文本");
        return result;
      },
    },
    ffmpeg: signal => { requireWorkspace(); return createWorkspaceFfmpeg(cwd, signal); },
    executeFfmpeg: (request, emit, signal) => { requireWorkspace(); return executeWorkspaceFfmpeg(cwd, request, emit, signal); },
    media: workspaceAvailable ? {
      listModels: listMediaModels,
      generateImage: (request, signal) => generate("image", request, signal),
      generateVideo: (request, signal) => generate("video", request, signal),
      generateAudio: (request, signal) => generate("audio", request, signal),
    } : undefined,
    // SDK 文件工具默认直接读写本机磁盘：插件没传 operations 时改用上面的 files，统一经过工作区路径校验、文件锁与文件存储。
    sdk: {
      defineTool,
      createWriteToolDefinition: (directory, options) => createWriteToolDefinition(directory, { ...options, operations: options?.operations ?? {
        writeFile: (path, content) => files.writeFile(path, content),
        mkdir: path => files.mkdir(path, true),
      } }),
      createEditToolDefinition: (directory, options) => createEditToolDefinition(directory, { ...options, operations: options?.operations ?? {
        readFile: path => files.readFile(path),
        writeFile: (path, content) => files.writeFile(path, content),
        access: path => files.access(path),
      } }),
      createLsToolDefinition: (directory, options) => createLsToolDefinition(directory, { ...options, operations: options?.operations ?? {
        exists: path => files.access(path, true).then(() => true, () => false),
        stat: path => files.stat(path, true),
        readdir: path => files.readdir(path, true),
      } }),
      createReadToolDefinition: (directory, options) => {
        const operations = options?.operations ?? {
          readFile: (path: string) => files.readFile(path, true),
          access: (path: string) => files.access(path, true),
          detectImageMimeType: (path: string) => files.detectImageMimeType(path, true),
        };
        const tool = createReadToolDefinition(directory, { ...options, operations: {
          ...operations,
          readFile: async path => readDocument(path, await operations.readFile(path)),
        } });
        return { ...tool, description: `${tool.description}\nHTML、Markdown、JSON、XML、配置和代码文件读取原文；Office、OpenDocument、RTF、EPUB、CSV、PDF 在本地解析为 Markdown。offset/limit 对应读取后的行。扫描 PDF 需要先做 OCR。` };
      },
      detectSupportedImageMimeTypeFromFile: path => files.detectImageMimeType(path, true),
    },
  };
}

// ACT: 多租户下对话不带这些内置工具，因为它们会让成员借服务器做越界的事：
// pluginDeveloper 会往平台里安装插件并在服务器上执行构建；browser、webFetch 会从服务器发起任意网址的请求，能探到主机所在的内网；
// assetOperator 可以直接读写整个素材库；ffmpeg 按模型给的参数在服务器上执行。
// 管理员自己安装的第三方工具不在此列。新增内置工具时要先判断是否该加进来。
const multiTenantBlockedTools = new Set(["pluginDeveloper", "browser", "webFetch", "assetOperator", "ffmpeg"]);

export async function createAgentTools(cwd: string, canvas?: CanvasContext, question?: QuestionContext, includeMcp = true): Promise<ToolDefinition[]> {
  // 多租户下插件由管理员在插件市场统一安装，对话里不提供“自己装插件”的工具，也不接外部 MCP 服务。
  const tools = isMultiTenantEnabled() ? [] : createPluginMarketTools(question);
  const context = createAgentToolContext(cwd, {}, canvas, question);
  type Source = { kind: "node" | "tool" | "mcp"; name: string; revision: string; loadError?: string };
  const batches: { source: Source; definitions: ToolDefinition[] }[] = [];
  const owners = new Map<string, string[]>(tools.map(tool => [tool.name, ["Toonflow"]]));
  function report(source: Source, message = "") {
    if (source.kind === "mcp") {
      if (message) console.warn("MCP", message);
      return;
    }
    recordToolIssue(source.kind, source.name, source.revision, message);
  }

  // 同一个包只要有一条声明无效，就不发布这个包中的任何工具。
  async function stage(source: Source, load: () => Promise<{ definitions: ToolDefinition[]; prompt?: string }>) {
    const label = source.kind + ":" + source.name;
    if (source.loadError) return report(source, source.loadError);
    try {
      const { definitions, prompt } = await load();
      if (!Array.isArray(definitions)) throw new Error("工具声明无效");
      const checked = Array.from(definitions, tool => {
        if (!tool || typeof tool.name !== "string" || !tool.name.trim() || typeof tool.execute !== "function") {
          throw new Error(t`${label} 返回了无效的工具`);
        }
        return { ...tool, promptGuidelines: [...(prompt ? [prompt] : []), ...(tool.promptGuidelines ?? [])] };
      });
      for (const tool of checked) {
        const names = owners.get(tool.name) ?? [];
        names.push(label);
        owners.set(tool.name, names);
      }
      batches.push({ source, definitions: checked });
    } catch {
      report(source, label + " · " + translateMessage("工具加载或校验失败，请检查配置和工具声明"));
    }
  }

  const nodeServices = await listNodeServerTools();
  for (const item of nodeServices) {
    await stage({ ...item, kind: "node" }, async () => {
      const { plugin, metadata, config } = await loadNodeServerTool(item.name, item.revision);
      return { definitions: await plugin.createTools({ ...context, config }), prompt: metadata.prompt };
    });
  }
  for (const item of await listTools()) {
    if (!item.enabled || (isMultiTenantEnabled() && multiTenantBlockedTools.has(item.name))) continue;
    if (nodeServices.some(node => node.name === item.name)) {
      recordToolIssue("tool", item.name, item.revision, translateMessage("同名节点已声明配套工具，独立工具未装配"));
      continue;
    }
    await stage({ ...item, kind: "tool" }, async () => {
      const { plugin, metadata } = await loadTool(item.name, undefined, item.revision);
      const config = validateToolConfig(plugin, item.config);
      return { definitions: await plugin.createTools({ ...context, config }), prompt: metadata.prompt };
    });
  }
  if (includeMcp && !isMultiTenantEnabled()) {
    await stage({ kind: "mcp", name: "MCP", revision: "" }, async () => ({ definitions: await createMcpAgentTools() }));
  }
  // 不按枚举顺序选择同名实现。冲突双方都拒绝，保留平台已注册的工具。
  for (const { source, definitions } of batches) {
    const conflict = definitions.find(tool => (owners.get(tool.name)?.length ?? 0) > 1);
    if (conflict) {
      const duplicate = conflict.name + " (" + owners.get(conflict.name)?.join(", ") + ")";
      report(source, t`工具名称重复：${duplicate}`);
      continue;
    }
    report(source);
    for (const tool of definitions) tools.push(tool);
  }
  return tools;
}
