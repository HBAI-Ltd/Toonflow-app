import { setTimeout as delay } from "node:timers/promises";
import type { Request } from "express";
import { errorFromCause } from "@/lib/responseFormat";
import { applyDesktopUpdate, checkDesktopUpdate, downloadDesktopUpdate, getDesktopUpdate } from "@/utils/desktop";
import { databaseWriteBlock, readDatabaseSettings } from "@/utils/database/settings";
import { storageWriteBlock, readStorageSettings } from "@/utils/storage/settings";
import { requireAdmin } from "./control";
import { deploymentBlock, hasOtherInstances } from "./deployment";
import { readHost } from "./host";
import { checkSitePackage, type SitePackage } from "./sitePackage";
import type { SiteRuntime } from "./siteRuntime";
import { hasPendingWrites } from "./transfer";

type UpdateState = {
  phase: "idle" | "checking" | "available" | "current" | "downloading" | "restarting" | "installer" | "failed" | "unavailable";
  latestVersion?: string;
  latestHash?: string;
  requiresAuthorization?: boolean;
  message?: string;
  received?: number;
  total?: number;
  usesSystemInstaller?: boolean;
};

// 所有管理员共用同一次检查。安装只接收已展示的目标版本，不从请求中读取下载地址、摘要或本地路径。
let state: UpdateState = { phase: "idle" };
let candidate: SitePackage | undefined;

function fail(cause: unknown) {
  state = { phase: "failed", message: errorFromCause(cause).message };
}

function conflict(message: string): never {
  throw Object.assign(new Error(message), { status: 409 });
}

export async function systemUpdate(req: Request) {
  requireAdmin(req);
  const { desktop, appVersion } = req.app.locals;
  if (!desktop) return { version: appVersion, ...state };
  const info = await getDesktopUpdate(req);
  if (info.installFailure) {
    req.app.locals.multiTenant.restarting = false;
    state = { phase: "unavailable", message: "上次安装未通过版本核验，请在主机上使用完整安装包重新安装。" };
    return { version: info.version, ...state, downloadUrl: info.installFailure.downloadUrl };
  }
  if (state.phase === "restarting" && info.error) {
    req.app.locals.multiTenant.restarting = false;
    fail(new Error(info.error));
  }
  const progress = state.phase === "downloading" && info.updateProgress;
  return { version: info.version, hash: info.hash, ...state, ...(progress && { received: progress.received, total: progress.total }) };
}

async function check(req: Request) {
  const { desktop, appVersion, siteRuntime } = req.app.locals;
  if (desktop) {
    await checkDesktopUpdate(req);
    const info = await getDesktopUpdate(req);
    if (info.error) throw new Error(info.error);
    if (!info.canUpdate || info.channel === "dev") {
      state = { phase: "unavailable", message: "当前桌面版本不支持应用内更新，请在主机上安装正式版。" };
      return;
    }
    if (await hasOtherInstances()) {
      state = { phase: "unavailable", latestVersion: info.latestVersion, message: "同一站点还有其他实例，请在主机上统一更新。" };
      return;
    }
    if (!info.updateAvailable || Bun.semver.order(info.latestVersion, info.version) < 0) {
      state = { phase: "current" };
      return;
    }
    if (!info.latestHash) throw new Error("更新包缺少目标构建号，请重新检查");
    state = {
      phase: "available", latestVersion: info.latestVersion, latestHash: info.latestHash, usesSystemInstaller: info.usesSystemInstaller,
      requiresAuthorization: process.platform === "linux" && process.env.TOONFLOW_INSTALL_METHOD === "deb",
    };
    return;
  }
  const runtime: SiteRuntime | undefined = siteRuntime;
  const pkg = await checkSitePackage(appVersion, runtime?.source, runtime?.localDirectory);
  if (!pkg) {
    state = { phase: "current", message: runtime?.source === "local" ? "未找到适用的新版站点包。请将当前架构的站点包和同名 .sha256 文件放入站点安装目录，Docker 部署请放入数据卷根目录。" : undefined };
  } else if (!runtime || await hasOtherInstances()) {
    state = { phase: "unavailable", latestVersion: pkg.version, message: "源码、集群或其他进程托管的站点，请在主机上统一更新。" };
  } else {
    candidate = pkg;
    state = { phase: "available", latestVersion: pkg.version };
  }
}

export function checkSystemUpdate(req: Request) {
  requireAdmin(req);
  if (["checking", "downloading", "restarting"].includes(state.phase)) conflict("更新操作正在执行，请稍后再试");
  candidate = undefined;
  state = { phase: "checking" };
  void check(req).catch(fail);
  return { version: req.app.locals.appVersion, ...state };
}

async function ensureIdle(req: Request) {
  const [{ hasActiveTasks }, { hasActiveAgentRuns }] = await Promise.all([import("@/utils/media/tasks"), import("@/agent/runtime/sessions")]);
  if (await hasOtherInstances()) conflict("同一站点还有其他实例，请在主机上统一更新");
  const [host, database, storage] = await Promise.all([readHost(req), readDatabaseSettings(req), readStorageSettings(req)]);
  if (host.pending) conflict("已选择切回单机模式，请先取消切换或在主机上更新");
  if (database.pending || storage.pending) conflict("数据库或文件存储设置尚未生效，请先按新配置重启站点再更新");
  // 本次操作的审计日志在发送响应后才写入，给它和正在收尾的短请求留出时间。
  const deadline = performance.now() + 3000;
  while (hasPendingWrites(req) && performance.now() < deadline) await delay(80);
  const reason = deploymentBlock() ?? databaseWriteBlock() ?? storageWriteBlock();
  if (reason) conflict(reason);
  if (hasPendingWrites(req) || hasActiveTasks() || hasActiveAgentRuns()) {
    conflict("还有写入、生成或对话任务，请等待任务结束后再更新");
  }
}

async function install(req: Request, signal: AbortSignal) {
  const { desktop, multiTenant, siteRuntime, restartSite } = req.app.locals;
  await ensureIdle(req);
  if (desktop) {
    const info = await getDesktopUpdate(req);
    if (!info.updateReady) await downloadDesktopUpdate(req);
    const prepared = await getDesktopUpdate(req);
    if (prepared.latestVersion !== state.latestVersion || prepared.latestHash !== state.latestHash || !prepared.updateReady) {
      conflict("更新目标已变化，请重新检查更新");
    }
    await ensureIdle(req);
    multiTenant.restarting = !prepared.usesSystemInstaller;
    if (!prepared.usesSystemInstaller) state.phase = "restarting";
    await applyDesktopUpdate(req);
    if (prepared.usesSystemInstaller) state.phase = "installer";
    return;
  }
  const runtime: SiteRuntime | undefined = siteRuntime;
  if (!candidate || !runtime) conflict("请重新检查更新");
  const prepared = await runtime.prepare(candidate, signal, (received, total) => {
    state.received = received;
    state.total = total;
  });
  // 下载可能耗时较长。切换前重新确认任务已经结束，随后同步关闭新写入的入口。
  try {
    await ensureIdle(req);
    signal.throwIfAborted();
  } catch (error) {
    await prepared.discard();
    throw error;
  }
  multiTenant.restarting = true;
  state.phase = "restarting";
  await restartSite(prepared.launch);
}

export function applySystemUpdate(req: Request, version: string, hash?: string) {
  requireAdmin(req);
  if (state.phase !== "available" || state.latestVersion !== version || state.latestHash !== hash) conflict("更新状态已变化，请重新检查更新");
  state = { ...state, phase: "downloading" };
  const { multiTenant } = req.app.locals;
  const controller = new AbortController();
  const job = install(req, controller.signal).catch(cause => {
    if (!controller.signal.aborted) multiTenant.restarting = false;
    fail(cause);
  }).finally(() => { multiTenant.stopUpdate = undefined; });
  // 停机时只收尾这一次的下载与解压，不扫描或删除历史版本。
  multiTenant.stopUpdate = () => {
    controller.abort();
    return job;
  };
  return { version: req.app.locals.appVersion, ...state };
}
