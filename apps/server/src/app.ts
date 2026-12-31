import "@toonflow2/webHook";
import logger from "morgan";
import express from "express";
import cors from "cors";
import { z } from "zod";
import { dirname, resolve } from "node:path";
import { lstat, readFile, readdir, unlink } from "@toonflow/file";
import { isGlbUpload } from "@toonflow/node-shared/glb";
import type { Request, Response, NextFunction } from "express";
import buildRoute from "@/core";
import { errorFromCause } from "@/lib/responseFormat";
import { validateFields } from "@/lib/middleware";
import desktopRequest from "@/lib/desktop";
import { getRuntimePlatform } from "@/lib/platform";
import initializePlugins from "@/utils/plugins/initialize";
import { panelNameFromFile } from "@toonflow/panel-scaffold/metadata";
import { languageRequest, runWithLocale, setLocaleFallback, translateError, translateMessage } from "@/lib/i18n";
import { detectLocale, normalizeLocale } from "@toonflow/i18n";
import { useFileCatalogs } from "@toonflow/i18n/node";
import { canvasPrompt } from "@toonflow/tool-canvas/runtime";
import type { ResolveModelRunner } from "@/types/localModels";
import { configureModelRunners } from "@/utils/localModel/runners";
import { prepareProjectsRoot, readStartup } from "@/utils/multiTenant/mode";
import { createAdminPath, updateStartupFile } from "@/utils/multiTenant/startup";
import { prepareDatabase } from "@/utils/database";
import { prepareStorage } from "@/utils/storage";
import type { RunMode } from "@/utils/multiTenant/mode";

export async function createApp({
  webRoot,
  appVersion = "",
  dataDirectory,
  toolsRoot,
  nodesRoot,
  extRoot,
  panelRoot,
  skillsRoot,
  agentsRoot,
  pluginRevision,
  onToolsReady,
  resolveModelRunner,
  mode,
  startup: initialStartup,
}: {
  webRoot: string;
  appVersion?: string;
  dataDirectory?: string;
  toolsRoot?: string;
  nodesRoot?: string;
  extRoot?: string;
  panelRoot?: string;
  skillsRoot?: string;
  agentsRoot?: string;
  pluginRevision?: string;
  onToolsReady?: () => void;
  resolveModelRunner?: ResolveModelRunner;
  mode?: RunMode;
  startup?: Awaited<ReturnType<typeof readStartup>>;
}) {
  // 先读启动配置再打开配置文件，避免多租户初始化时读取或清理单机设置。
  useFileCatalogs(resolve(webRoot, "locales"));
  const directory = resolve(dataDirectory ?? process.env.TOONFLOW_DATA_DIR ?? resolve(import.meta.dirname, "../../../data"));
  process.env.TOONFLOW_DATA_DIR = directory;
  let startup = mode === undefined && initialStartup ? initialStartup : await readStartup(directory, mode);
  process.env.TOONFLOW_MODE = startup.mode;
  const { default: conf } = await import("@/utils/conf");
  const { prepareDeployment, deploymentInitialized } = await import("@/utils/multiTenant/deployment");
  for (let hop = 0; ; hop++) {
    await prepareDatabase(dirname(conf.path), startup);
    if (startup.mode !== "multiTenant" || !await prepareDeployment(dirname(conf.path), webRoot, appVersion)) break;
    if (hop >= 8) throw new Error("数据源连续切换次数过多，请核对启动配置");
    startup = await readStartup(directory, startup.mode);
  }
  // 文件存储同样在加载路由前确定，单机与多租户相同：没有配置时是本机磁盘，配置了云端存储时项目文件全部放在存储里。
  const storageRoot = await prepareStorage(dirname(conf.path), startup);
  if (startup.mode === "multiTenant") await prepareProjectsRoot(dirname(conf.path), startup.projectsDirectory, storageRoot);
  const { preparePluginDB } = await import("@/utils/plugins/pluginDB");
  await preparePluginDB();
  const providerDirectory = resolve(dirname(conf.path), "providers");
  const providerDirectoryInfo = await lstat(providerDirectory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (providerDirectoryInfo) {
    if (providerDirectoryInfo.isSymbolicLink() || !providerDirectoryInfo.isDirectory()) throw new Error("供应商目录不能是符号链接或文件");
    // ACT: 仅迁移清理已移除的内置适配文件；不递归删除目录，不改其他用户供应商。
    for (const file of await readdir(providerDirectory, { withFileTypes: true })) {
      if (file.name.toLowerCase() !== "tfrouter.ts" || (!file.isFile() && !file.isSymbolicLink())) continue;
      await unlink(resolve(providerDirectory, file.name)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
    }
  }
  const hostLocale = () => normalizeLocale(conf.get("settings.ui.language"))
    ?? detectLocale([Intl.DateTimeFormat().resolvedOptions().locale]);
  setLocaleFallback(hostLocale);
  // 用云端文件存储时插件以存储为准：先从存储取回插件和内置插件的安装标记，再装内置插件，装完再同步一次后加载路由。
  const { pluginSyncTrigger, requestPluginSync, startPluginSync } = await import("@/utils/plugins/sync");
  await requestPluginSync();
  const toolRevisions = dataDirectory && toolsRoot
    ? await (await import("@/utils/plugins/initializeTools")).default(toolsRoot, pluginRevision) : new Map<string, string>();
  onToolsReady?.();
  if (dataDirectory && nodesRoot) {
    // 独立服务同版本换包时也要同步内置节点。桌面端已经传入构建摘要。
    await initializePlugins(resolve(dataDirectory, "nodes"), nodesRoot, /^[a-z][a-zA-Z0-9]*\.umd\.js$/, pluginRevision, pluginRevision === appVersion);
  }
  if (dataDirectory && panelRoot) {
    const { panelDirectory, installBundledPanel } = await import("@/utils/plugins/panels");
    // 开发环境也比较面板产物，新增面板在下次启动时即可安装。
    await initializePlugins(panelDirectory, panelRoot, {
      test: fileName => !!panelNameFromFile(fileName),
      install: installBundledPanel,
    }, pluginRevision ?? "dev", pluginRevision === undefined || pluginRevision === appVersion);
  }
  if (dataDirectory && extRoot) {
    const { default: initializeExt } = await import("@/utils/plugins/initializeExt");
    await initializeExt(resolve(dataDirectory, "ext"), extRoot, pluginRevision);
  }
  // ACT: 技能和团队只补首次安装，保留用户修改。
  if (dataDirectory && skillsRoot) await initializePlugins(resolve(dataDirectory, "skills"), skillsRoot);
  if (dataDirectory && agentsRoot) await initializePlugins(resolve(dataDirectory, "agents"), agentsRoot);
  await startPluginSync();
  const app = express();
  app.locals.toolRevisions = toolRevisions;
  app.locals.appVersion = appVersion;
  if (getRuntimePlatform().desktop) {
    // 关窗偏好由本机宿主读写当前模式的配置，多租户网页账号没有这项权限。
    app.locals.getDesktopCloseBehavior = () => conf.get("settings.desktopCloseBehavior");
    app.locals.setDesktopCloseBehavior = (value: "tray" | "quit" | "ask") => conf.set("settings.desktopCloseBehavior", value);
    app.locals.watchDesktopTraySettings = (refresh: () => void) => {
      // 保存设置的请求可能仍带着旧语言，托盘始终使用本机刚保存的偏好。
      const update = () => runWithLocale(hostLocale(), refresh);
      const stopBehavior = conf.onDidChange("settings.desktopCloseBehavior", update);
      const stopLanguage = conf.onDidChange("settings.ui.language", update);
      return () => {
        stopBehavior();
        stopLanguage();
      };
    };
  }
  app.locals.multiTenant = { enabled: startup.mode === "multiTenant", port: startup.port, locked: startup.locked, webRoot };
  if (startup.mode === "multiTenant") {
    // 启动参数只决定本次运行模式，补写入口不能把临时指定的模式永久保存。
    const adminPath = startup.adminPath ?? (await updateStartupFile(dirname(conf.path), saved => ({
      mode: "standalone", ...saved, adminPath: saved?.adminPath ?? createAdminPath(),
    }))).adminPath!;
    app.locals.multiTenant.adminPath = adminPath;
    app.use((req, res, next) => {
      if (req.path === adminPath || req.path === adminPath + "/") {
        if (req.method !== "GET" && req.method !== "HEAD") return res.sendStatus(404);
        return res.set({ "Cache-Control": "no-store", "Referrer-Policy": "strict-origin" }).sendFile(resolve(webRoot, "index.html"));
      }
      // 只剥掉真实后台入口，继续走同一套接口、权限与审计，日志不含随机路径。
      if (req.path.startsWith(adminPath + "/api/")) {
        res.locals.adminPath = adminPath;
        req.originalUrl = req.url = req.url.slice(adminPath.length);
      }
      next();
    });
  }
  // ACT: 内置身份取自当前发行包的目录，不依赖作者或安装记录；更新后的同名插件仍属于内置插件。
  app.locals.builtinPlugins = Object.fromEntries(await Promise.all(
    Object.entries({ tool: toolsRoot, node: nodesRoot, ext: extRoot, panel: panelRoot, skill: skillsRoot, agent: agentsRoot }).map(async ([type, root]) => {
      const entries = root ? await readdir(root, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return [];
        throw error;
      }) : [];
      const nameFromFile = type === "panel" ? panelNameFromFile : type === "ext" ? (await import("@/utils/plugins/ext")).extNameFromFile : undefined;
      const pattern = type === "tool" ? /^[a-z][a-zA-Z0-9]*\.tool\.js$/ : /^[a-z][a-zA-Z0-9]*\.umd\.js$/;
      const names = entries.flatMap(entry => {
        if (type === "skill" || type === "agent") return entry.isDirectory() ? [entry.name] : [];
        if (!entry.isFile()) return [];
        if (nameFromFile) return nameFromFile(entry.name) ?? [];
        return pattern.test(entry.name) ? [entry.name.replace(/\.(?:tool|umd)\.js$/, "")] : [];
      });
      return [type, new Set(names)];
    }),
  ));

  if (getRuntimePlatform().development) {
    await buildRoute();
    app.use(logger("dev"));
  }
  app.use(cors());
  app.use(languageRequest);
  const { multiTenantAccess, prepareMultiTenant, moduleParser, moduleHandler } = await import("@/utils/multiTenant/runtime");
  app.locals.multiTenant.close = await prepareMultiTenant(webRoot);
  await deploymentInitialized();
  app.use(multiTenantAccess);
  if (startup.mode === "multiTenant") {
    const { assertAssetUser } = await import("@/utils/assets");
    app.use("/api/assets", validateFields({ expectedUserId: z.uuid() }, "query"), (req, _res, next) => {
      assertAssetUser(req.query.expectedUserId);
      next();
    });
  }
  app.use(pluginSyncTrigger);
  const { initializePluginServerRuntime } = await import("@/utils/pluginServer");
  initializePluginServerRuntime(app);
  app.use("/api/pluginServer/message", express.json({ limit: "12mb" }));
  app.use("/a2a", express.json({ limit: "2mb" }));
  const readBinary = express.raw({ type: "application/octet-stream", limit: "100mb" });
  app.use("/api/assets/save", readBinary);
  // GLB 在工作区路由核对项目与路径后再按文件头接收。
  app.use("/api/workspaces/files/write", (req, res, next) =>
    req.method === "PUT" && isGlbUpload(req.query) ? next() : readBinary(req, res, next));
  app.use(moduleParser);
  app.use(express.json({ limit: "100mb" }));
  app.use(express.urlencoded({ extended: true, limit: "100mb" }));
  app.use("/api/desktop", desktopRequest);
  app.use(moduleHandler);

  const router = await import("@/router");
  router.default(app);
  const [{ createMcpRouter }, { getMcpTools, runInMcpRequest }, { authorizeMcp }, { skillResources }] = await Promise.all([
    import("@toonflow/mcp"),
    import("@/utils/mcp/tools"),
    import("@/utils/mcp/control"),
    import("@/utils/mcp/resources"),
  ]);
  app.use("/mcp", createMcpRouter({ getTools: getMcpTools, instructions: canvasPrompt, authorize: authorizeMcp, resources: skillResources,
    runInRequest: runInMcpRequest,
    translate: translateMessage,
    translateError,
  }));
  const { createA2aRouter } = await import("@/agent/a2a");
  app.use("/a2a", createA2aRouter());
  // 宿主页在插件加载前取走凭据。普通 fetch、子框架和静态资源请求不下发凭据。
  const { pageKey } = await import("@/utils/plugins/pluginDBAccess");
  app.use(async (req, res, next) => {
    if (req.path !== "/" && req.path !== "/index.html") return next();
    const destination = req.get("sec-fetch-dest");
    if (destination ? destination !== "document" : !req.get("accept")?.includes("text/html")) return next();
    if (getRuntimePlatform().development && req.method === "HEAD" && req.get("x-toonflow-vite") === "1") {
      return res.set({ "Cache-Control": "no-store", "X-Toonflow-Plugin-Host": pageKey() }).end();
    }
    if (req.method !== "GET") return next();
    const html = await readFile(resolve(webRoot, "index.html"), "utf8").catch((cause: NodeJS.ErrnoException) => {
      if (cause.code !== "ENOENT") throw cause;
    });
    if (!html) return next();
    res.set("Cache-Control", "no-store").type("html").send(html.replace("<head>", `<head><meta name="toonflowPluginHost" content="${pageKey()}">`));
  });
  app.use(express.static(webRoot));
  // 没有对应接口的 /api 请求回统一格式的 404，不落到 Express 默认的英文 HTML；静态资源和页面路由不经过这里。
  // 这不是一次操作：多租户入口已登记的操作日志看到这个标记就不记。
  app.use("/api", (_request: Request, response: Response) => {
    response.locals.unaudited = true;
    throw Object.assign(new Error("接口不存在"), { status: 404 });
  });

  // 错误处理
  app.use((err: Error & { status?: number }, request: Request, response: Response, next: NextFunction) => {
    if (response.headersSent) return next(err);
    const body = errorFromCause(err);
    // ACT: 4xx 是已回给调用方的预期失败（如先读后建的 ENOENT、幂等建目录的 EEXIST），只记录 5xx，避免淹没真正的服务端错误。
    if (body.code >= 500) console.error(err);
    response.status(body.code).json(body);
  });

  const { initializeMobileLinkRuntime } = await import("@/utils/mobileLink");
  initializeMobileLinkRuntime(app);
  configureModelRunners(resolveModelRunner);
  return app;
}
