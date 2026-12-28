import type { Request } from "express";
import { z } from "zod";
import { adminAccountSchema, assertDatabaseSecret, databaseTarget, imageMatches, passwordSchema } from "@toonflow/multi-tenant-scaffold";
import { databaseState } from "@/utils/database";
import { prepareSetupDatabase, previewSetupDatabase, readSetupDatabase } from "@/utils/database/settings";
import { storageInputSchema } from "@/utils/storage/config";
import { prepareSetupStorage, previewSetupStorage, readStorageSettings } from "@/utils/storage/settings";
import type { Identity } from "./context";
import { assertPortFree, createAdminPath, driverSettingSchema, lanAddresses, probePort, readStartupFile, setupStepsSchema, startupSchema, updateStartupFile, type StartupFile } from "./startup";
import { assertAppRequest } from "@/utils/mcp/control";
import { isLocalHostRequest } from "@/utils/workspace";
import { accessControl, accounts, dataDirectory, requireAdmin } from "./control";
import { readSetupPrompts } from "./inventory";
import { isEnabled } from "./mode";

const portLocked = !!process.env.TOONFLOW_SERVER_PORT;
const localOnly = process.env.TOONFLOW_ADVERTISE_LOOPBACK === "1";
// 不同窗口独立核对。把端口和后台路径一起绑定到这次预览，不缓存账号或密码。
const accessPreviews = new Map<string, { port: number; adminPath: string; readyAt: number }>();

// 没有修改的驱动不提交，沿用主机上已保存的配置。
export const hostEnableSchema = z.strictObject({
  userName: adminAccountSchema.optional(),
  password: passwordSchema.min(24).regex(/[a-z]/).regex(/[A-Z]/).regex(/[0-9]/).regex(/[^a-zA-Z0-9\s]/).optional(),
  accessId: z.uuid().optional(),
  port: z.number().int().min(portLocked ? 1 : 1024).max(65535),
  database: driverSettingSchema.optional(),
  storage: storageInputSchema.optional(),
  setupSteps: setupStepsSchema.optional(),
  setupValues: startupSchema.shape.setupValues,
});
export const hostPreviewSchema = hostEnableSchema.pick({ database: true, storage: true, userName: true }).extend({ access: z.literal(true).optional() });

function fail(message: string, status: number): never { throw Object.assign(new Error(message), { status }); }
function runtime(req: Request) { return req.app.locals.multiTenant as { webRoot: string; port: number; locked: boolean; adminPath?: string }; }

// 多租户启动时会用启动参数重置同名管理员的密码，避免导出的初始密码立刻失效。
function checkNewAdmin(userName: string) {
  if (!process.env.TOONFLOW_ADMIN_USER || !process.env.TOONFLOW_ADMIN_PASSWORD) return;
  const admin = adminAccountSchema.safeParse(process.env.TOONFLOW_ADMIN_USER);
  if (admin.success && admin.data.toLowerCase() === userName.toLowerCase()) {
    fail("这台电脑已为该账号指定密码，重启后会覆盖随机密码。请换一个管理员账号。", 409);
  }
}

// 撤销开启后，已保存的库可能与这个单机进程启动时的库不同。
function savedTarget(saved?: StartupFile) {
  if (saved?.database && !databaseState().locked) return prepareSetupDatabase(saved.database).target;
  return databaseTarget(dataDirectory);
}

// 单机模式下只有主机本机的页面可以操作；多租户模式下只有管理员。开启与切回、文件存储设置都用它判断。
export function authorizeHost(req: Request) {
  assertAppRequest(req);
  if (isEnabled()) {
    const user = req.res?.locals.multiTenantUser as Identity | undefined;
    if (!user) fail("请先登录 Toonflow", 401);
    if (user.role !== "admin") fail("当前账号尚未开放此功能", 403);
  } else if (!isLocalHostRequest(req)) fail("请在运行 Toonflow 的电脑上操作，或通过启动配置开启多租户", 403);
}

export async function readHost(req: Request) {
  authorizeHost(req);
  const saved = await readStartupFile(dataDirectory);
  const { locked, port } = runtime(req);
  if (isEnabled()) {
    return {
      mode: "multiTenant" as const, locked, port, portLocked, localOnly, addresses: lanAddresses(port), adminPath: runtime(req).adminPath,
      // 已经改回单机模式、等待重启。
      pending: !locked && saved?.mode === "standalone",
    };
  }
  // 单机界面展示下次启动的端口，刚保存的选择要立即生效，环境变量始终优先。
  const nextPort = portLocked ? port : saved?.port ?? port;
  const [adminConfigured, database, storage, { prompts }] = await Promise.all([
    accessControl(() => accounts.isConfigured(savedTarget(saved))), readSetupDatabase(), readStorageSettings(req), readSetupPrompts(runtime(req).webRoot),
  ]);
  const projectsDirectory = process.env.TOONFLOW_PROJECTS_DIR;
  return {
    mode: "standalone" as const, locked, port: nextPort, portLocked, localOnly, addresses: lanAddresses(nextPort),
    adminConfigured, database, prompts, adminPath: saved?.mode === "multiTenant" ? saved.adminPath : undefined,
    storage: {
      locked: storage.locked || !!projectsDirectory, drivers: storage.drivers,
      saved: projectsDirectory ? { driver: "local", projectsDirectory } : storage.saved,
    },
    // 已经开启、等待重启。
    pending: saved?.mode === "multiTenant",
  };
}

function authorizeHostChange(req: Request) {
  authorizeHost(req);
  if (runtime(req).locked) fail("运行模式由启动参数指定，不能在这里修改", 409);
}

// 向导分别预览驱动和访问地址，不连接数据库或文件存储，也不写入启动配置。
export async function previewHost(req: Request, input: z.infer<typeof hostPreviewSchema>) {
  authorizeHostChange(req);
  if (isEnabled()) fail("只能在单机模式下预览开启配置", 403);
  const { database, storage, access, userName } = hostPreviewSchema.parse(input);
  const saved = await readStartupFile(dataDirectory);
  if (saved?.mode === "multiTenant") fail("多租户已开启，请刷新后查看访问地址", 409);
  if ([database, storage, access].filter(Boolean).length !== 1 || (userName && !access)) fail("请单独预览一项设置", 400);
  if (database) return { summary: previewSetupDatabase(database, saved?.database) };
  if (storage) return { summary: previewSetupStorage(saved ?? { mode: "standalone" }, storage) };
  if (userName) checkNewAdmin(userName);
  const port = portLocked ? runtime(req).port : await probePort();
  const accessId = crypto.randomUUID();
  const adminPath = saved?.adminPath ?? createAdminPath();
  if (accessPreviews.size >= 32) accessPreviews.delete(accessPreviews.keys().next().value!);
  accessPreviews.set(accessId, { port, adminPath, readyAt: performance.now() + 5000 });
  return { port, accessId, adminPath, addresses: lanAddresses(port) };
}

// 开启多租户：写入本机启动配置，重启后生效。运行中的进程不切换模式。
export async function enableHost(req: Request, input: z.infer<typeof hostEnableSchema>) {
  authorizeHostChange(req);
  if (isEnabled()) {
    // 已经在多租户模式下：只用来撤销尚未生效的“切回单机模式”，端口与存储位置保持原样。
    await updateStartupFile(dataDirectory, saved => ({ ...saved, mode: "multiTenant" }));
    return { restartRequired: false, port: runtime(req).port, addresses: lanAddresses(runtime(req).port) };
  }
  const value = hostEnableSchema.parse(input);
  const preview = value.accessId && accessPreviews.get(value.accessId);
  if (!preview || preview.port !== value.port) fail("访问地址已失效，请返回上一步重新生成登录信息", 409);
  if (performance.now() < preview.readyAt) fail("请先保存登录信息，倒计时结束后再开启", 409);
  if (portLocked && value.port !== runtime(req).port) fail("访问端口由 TOONFLOW_SERVER_PORT 指定，请刷新后重试", 409);
  await updateStartupFile(dataDirectory, async saved => {
    if (saved?.mode === "multiTenant") fail("多租户已开启，请刷新后查看访问地址", 409);
    if (value.port !== req.socket.localPort) await assertPortFree(value.port);
    const { prompts, afterLogin } = await readSetupPrompts(runtime(req).webRoot);
    const steps = prompts.filter(prompt => !("fields" in prompt) && value.setupSteps?.includes(prompt.slot)).map(prompt => prompt.slot);
    if (steps.length !== (value.setupSteps?.length ?? 0)) fail("可用的引导步骤已变化，请刷新后重试", 409);
    // 只接受清单声明的字段，驱动配置、账号和密码不经过模块引导。
    for (const [slot, values] of Object.entries(value.setupValues ?? {})) {
      const prompt = prompts.find(item => item.slot === slot);
      if (!prompt || !("fields" in prompt)) fail("可用的引导步骤已变化，请刷新后重试", 409);
      for (const [key, input] of Object.entries(values)) {
        const field = prompt.fields.find(item => item.key === key);
        if (!field) fail("引导字段已变化，请刷新后重试", 409);
        if (field.type === "text") {
          if (typeof input !== "string" || input.length > field.maxLength) fail("请检查" + field.label, 400);
        } else if (typeof input === "string" || !imageMatches(input, field.maxBytes)) {
          fail(field.label + "的图片格式或大小不符合要求", 400);
        }
      }
    }
    const current = savedTarget(saved);
    const configured = await accessControl(() => accounts.isConfigured(current));
    if (configured && (value.userName || value.password)) fail("已有管理员，请刷新后沿用原账号", 409);
    if (configured && value.database) fail("已有管理员，请登录后台后再切换或迁移数据库", 409);
    const database = value.database ? prepareSetupDatabase(value.database, saved?.database) : undefined;
    const target = database?.target ?? current;
    if (target.engine === "mysql") assertDatabaseSecret();
    // 新站在管理员登录后接续，已有站点不重复提示完成或跳过的事项。
    const pending = configured ? saved?.setupSteps ?? [] : afterLogin;
    const setupSteps = [...new Set([...pending, ...steps])];
    const next = startupSchema.parse({
      ...prepareSetupStorage(saved ?? { mode: "standalone" }, value.storage),
      mode: "multiTenant", adminPath: preview.adminPath, setupSteps: setupSteps.length ? setupSteps : undefined,
      setupValues: Object.keys(value.setupValues ?? {}).length ? value.setupValues : undefined,
      ...(!portLocked && { port: value.port }), ...(database && { database: database.setting }),
    });
    if (!configured) {
      if (!value.userName || !value.password) fail("请返回上一步生成管理员登录信息", 400);
      checkNewAdmin(value.userName);
      // 端口、驱动和启动配置均已通过校验，只在目标库建首个管理员，不切换当前进程的连接。
      await accessControl(() => accounts.setup(value.userName!, value.password!, target));
    }
    return next;
  });
  accessPreviews.clear();
  return { restartRequired: true, port: value.port, addresses: lanAddresses(value.port) };
}

// 切回单机模式（或取消尚未生效的开启）：只改启动配置，多租户数据区、账号和项目全部保留。
export async function disableHost(req: Request) {
  authorizeHostChange(req);
  await updateStartupFile(dataDirectory, saved => ({
    ...saved, mode: "standalone", setupSteps: isEnabled() ? saved?.setupSteps : undefined, setupValues: undefined,
  }));
  return { restartRequired: isEnabled() };
}

// 后台只能完成或跳过已有步骤，不能借此新增步骤，也不接收业务配置。
export async function advanceHostSetup(req: Request, remaining: string[]) {
  requireAdmin(req);
  const updated = await updateStartupFile(dataDirectory, saved => {
    // 启动参数可临时开启多租户，保存进度不改变下次启动模式。
    if (!saved?.setupSteps || (saved.mode !== "multiTenant" && !runtime(req).locked)) fail("引导状态已变化，请刷新后重试", 409);
    const kept = saved.setupSteps.filter(step => remaining.includes(step));
    if (kept.length !== remaining.length || kept.some((step, index) => step !== remaining[index])) fail("引导状态已变化，请刷新后重试", 409);
    return { ...saved, setupSteps: kept.length ? kept : undefined };
  });
  return { setupSteps: updated.setupSteps ?? [] };
}
