import { createHmac, randomBytes } from "node:crypto";
import { connect, createServer } from "node:net";
import { networkInterfaces } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { z } from "zod";
import { setupValuesSchema } from "@toonflow/multi-tenant-scaffold/extension";
import { lstat, mkdir, readFile, realpath, withFileAccess, writeAtomic } from "@toonflow/file";

// 本机启动配置（数据目录下的 startup.json）：运行模式、多租户端口、项目存储位置或云端文件存储、多租户数据库。每台主机一份，单机与多租户都读，
// 属于宿主，不属于任何一个多租户模块。本文件在确定数据目录之前就会被加载，不能引用 conf 或其他依赖数据目录的模块。
// 另有开启多租户时用到的端口检查与局域网访问地址。

const defaultPort = 10888;
export const runModeSchema = z.enum(["standalone", "multiTenant"]);
export const driverNameSchema = z.string().max(96).regex(/^[a-z][a-zA-Z0-9]*$/).refine(name => name !== "local");
// 云端文件存储、多租户数据库：用哪个驱动，以及这个驱动自己的配置；配置内容由驱动校验。
export const driverSettingSchema = z.strictObject({ driver: driverNameSchema, config: z.record(z.string(), z.json()) });
export const setupStepsSchema = z.array(z.string().regex(/^[a-z][a-zA-Z0-9]{0,63}(?:\.[a-z][a-zA-Z0-9]{0,47})?$/)).max(64);
export const startupSchema = z.strictObject({
  mode: runModeSchema,
  // 待登录后继续的步骤（slot 或 slot.key），以及只在首次启动时交给模块的界面设置。
  setupSteps: setupStepsSchema.optional(),
  setupValues: setupValuesSchema.optional(),
  port: z.number().int().min(1).max(65535).optional(),
  adminPath: z.string().regex(/^\/[a-f0-9]{32}$/).optional(),
  projectsDirectory: z.string().min(1).max(4096).optional(),
  // 由“文件存储”设置写入；没有这一项时是本机磁盘。
  storage: driverSettingSchema.optional(),
  // 由后台“数据库”设置写入；没有这一项时是多租户数据区里的 SQLite 文件 multiTenant.sqlite。
  database: driverSettingSchema.optional(),
});
export type RunMode = z.infer<typeof runModeSchema>;
export type DriverSetting = z.infer<typeof driverSettingSchema>;
export type StartupFile = z.infer<typeof startupSchema>;

/** 读 startup.json；文件不存在时返回 undefined，内容无效时明确报错，不静默回退到单机模式。 */
export async function readStartupFile(dataDirectory: string) {
  const text = await readFile(resolve(dataDirectory, "startup.json"), "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (text === undefined) return undefined;
  try { return startupSchema.parse(JSON.parse(text)); }
  catch { throw new Error("启动配置 startup.json 无效：mode 只能是 standalone 或 multiTenant，port 为 1–65535 的整数，adminPath 为 / 加 32 位小写十六进制字符，projectsDirectory 为项目存储位置的绝对路径，storage 与 database 为 { driver, config }"); }
}

// 首次启用或升级时生成一次。共用随机主密钥的多实例需要在各自的数据目录中得到同一入口。
export function createAdminPath() {
  const secret = process.env.TOONFLOW_MULTI_TENANT_SECRET?.trim();
  const bytes = secret ? createHmac("sha256", secret).update("toonflow:multiTenant:adminPath:v1").digest().subarray(0, 16) : randomBytes(16);
  return "/" + bytes.toString("hex");
}

// 单进程内串行完成读、校验与整份写入，防止开启、驱动设置和向导进度互相覆盖。队列键不创建文件。
export function updateStartupFile(dataDirectory: string, update: (saved?: StartupFile) => StartupFile | Promise<StartupFile>) {
  return withFileAccess([resolve(dataDirectory, "startup.json.lock")], "write", async () => {
    const value = startupSchema.parse(await update(await readStartupFile(dataDirectory)));
    await writeAtomic(resolve(dataDirectory, "startup.json"), JSON.stringify(value, null, 2), { mode: 0o600 });
    return value;
  });
}

/** 实际生效的启动配置：依次取调用方参数、环境变量、startup.json，都没有时为单机模式。模式由参数或环境变量指定时 locked 为真。 */
export async function readStartup(dataDirectory: string, mode?: RunMode) {
  const saved = await readStartupFile(dataDirectory);
  const locked = mode !== undefined || !!process.env.TOONFLOW_MODE;
  const requested = runModeSchema.safeParse(mode ?? process.env.TOONFLOW_MODE ?? saved?.mode ?? "standalone");
  if (!requested.success) throw new Error("TOONFLOW_MODE 只能是 standalone 或 multiTenant");
  const port = Number(process.env.TOONFLOW_SERVER_PORT || saved?.port || defaultPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("TOONFLOW_SERVER_PORT 必须是 1–65535 之间的整数");
  const projectsDirectory = process.env.TOONFLOW_PROJECTS_DIR || saved?.projectsDirectory;
  if (process.env.TOONFLOW_CLUSTER === "1") {
    // 数据库由 resolveConnection 按驱动实际返回的引擎检查，外部驱动也可能返回 SQLite。
    if (projectsDirectory || !driverNameSchema.safeParse(process.env.TOONFLOW_STORAGE || saved?.storage?.driver).success) {
      throw new Error("集群必须使用共享文件存储，不能使用本机磁盘或指定项目目录");
    }
    if (requested.data !== "multiTenant" || !saved?.adminPath || !process.env.TOONFLOW_MULTI_TENANT_SECRET?.trim()) {
      throw new Error("集群请先配置多租户模式、后台入口和站点密钥");
    }
  }
  return { mode: requested.data, port, locked, adminPath: saved?.adminPath, projectsDirectory, storage: saved?.storage, database: saved?.database };
}

/**
 * 多租户项目文件的根位置：用云端文件存储时是存储里的 projects；否则是自定义位置（另一块磁盘、挂载的共享盘等），未指定时在多租户数据区内。
 * 云端存储不在启动时访问，连不上时服务照常启动；本机位置不存在时创建，已有内容原样使用，不清理、不迁移。
 */
export async function prepareProjectsRoot(dataDirectory: string, custom?: string, storageRoot?: string) {
  if (storageRoot && custom !== undefined) throw new Error("使用云端文件存储时不能再指定项目存储位置（TOONFLOW_PROJECTS_DIR 或 startup.json 的 projectsDirectory）");
  if (custom !== undefined && !isAbsolute(custom)) throw new Error("项目存储位置必须是绝对路径（TOONFLOW_PROJECTS_DIR 或 startup.json 的 projectsDirectory）");
  if (storageRoot) return resolve(storageRoot, "projects");
  const target = custom ? resolve(custom) : resolve(dataDirectory, "multiTenant", "projects");
  await mkdir(target, { recursive: true });
  const root = await realpath(target);
  if (!(await lstat(root)).isDirectory()) throw new Error("项目存储位置必须是文件夹");
  return root;
}

// ACT: 虚拟机、容器和代理软件的虚拟网卡地址别的电脑访问不到，按网卡厂商前缀和保留网段粗略排除（Hyper-V、VMware、VirtualBox、Docker、TAP/TUN）；
// 认不出的虚拟网卡仍会列出，全部是虚拟网卡时原样全列。要更准需改为读取系统路由表。
const virtualMacPrefixes = ["00:00:00", "00:15:5d", "00:50:56", "00:0c:29", "00:05:69", "08:00:27", "0a:00:27", "02:42", "00:ff"];
/** 这台主机在局域网里的访问地址，方便主机上的人把网址发给其他成员。 */
export function lanAddresses(port: number) {
  // Compose 默认只发布到宿主回环地址，容器网卡地址不作为成员入口。
  if (process.env.TOONFLOW_ADVERTISE_LOOPBACK === "1") return ["http://127.0.0.1:" + port];
  const items = Object.values(networkInterfaces()).flat()
    .filter(item => item?.family === "IPv4" && !item.internal && !/^(169\.254|198\.1[89])\./.test(item.address));
  const real = items.filter(item => !virtualMacPrefixes.some(prefix => item!.mac.toLowerCase().startsWith(prefix)));
  return (real.length ? real : items).map(item => `http://${item!.address}:${port}`);
}

// 监听 0 由系统分配可用端口。预览后不保留监听，确认开启时再核对同一个端口。
export function probePort(port = 0) {
  return new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.once("error", (cause: NodeJS.ErrnoException) => {
      if (port && cause.code === "EACCES") {
        reject(Object.assign(new Error(`系统不允许监听端口 ${port}，请检查系统保留端口范围和运行权限。`), { status: 409, code: cause.code }));
        return;
      }
      reject(Object.assign(new Error(port ? "访问端口已被占用，请返回上一步重新分配" : "无法分配访问端口，请稍后重试"), { status: 409 }));
    });
    probe.listen(port, () => {
      const address = probe.address();
      probe.close(() => {
        if (address && typeof address !== "string") resolve(address.port);
        else reject(Object.assign(new Error("无法分配访问端口，请稍后重试"), { status: 503 }));
      });
    });
  });
}

export async function assertPortFree(port: number) {
  const busy = () => Object.assign(new Error("访问端口已被占用，请返回上一步重新分配"), { status: 409 });
  // 先试着连一下：只监听本机回环地址的程序，下面的监听试探发现不了。
  await new Promise<void>((resolve, reject) => {
    const socket = connect({ host: "127.0.0.1", port, timeout: 800 });
    socket.once("connect", () => { socket.destroy(); reject(busy()); });
    socket.once("timeout", () => { socket.destroy(); resolve(); });
    socket.once("error", () => resolve());
  });
  await probePort(port);
}
